-- Arrest counts the website build reads (import-arrest-records, design D4;
-- ADR 0050). site_arrest_breakdown is not in this migration: its rows wait on
-- open questions 1 and 3 of that design.

-- One row per scope with at least one reached arrest: an agency
-- (agency_personnel_id null), or one agency_personnel row. It counts only
-- arrests in reached_record with published true and the charge and offense
-- rows of those arrests. An officer's row counts the arrests linked through
-- arrest_agency_personnel, where the link and the agency_personnel row are
-- both in reached_record with published true; its agency_id is the
-- agency_personnel row's agency. An agency's row counts all the agency's
-- arrests and is not a sum of officer rows.
-- first_month, last_month: first and last month of arrest_date, as YYYY-MM.
-- source_arrest_row_count: the sum of arrest.source_row_count.
-- distinct_charge_record_count: distinct (charge_code, charge_literal,
-- charge_level) within each arrest, summed.
-- distinct_offense_record_count: distinct (offense_code, description,
-- source_offenses) within each arrest, summed.
-- arrest_without_officer_count: arrests with no such officer link; null on an
-- officer's row.
create materialized view public.site_arrest_coverage as
with charge_record as (
    select
        ac.arrest_id,
        count(*) as row_count
    from public.arrest_charge as ac
    group by ac.arrest_id, ac.charge_code, ac.charge_literal, ac.charge_level
),

charge_measure as (
    select
        arrest_id,
        sum(row_count) as row_count,
        count(*) as record_count
    from charge_record
    group by arrest_id
),

offense_record as (
    select
        ao.arrest_id,
        count(*) as row_count
    from public.arrest_offense as ao
    group by ao.arrest_id, ao.offense_code, ao.description, ao.source_offenses
),

offense_measure as (
    select
        arrest_id,
        sum(row_count) as row_count,
        count(*) as record_count
    from offense_record
    group by arrest_id
),

arrest_measure as (
    select
        a.id as arrest_id,
        a.agency_id,
        a.arrest_date,
        a.source_row_count,
        coalesce(charge.row_count, 0) as charge_row_count,
        coalesce(charge.record_count, 0) as charge_record_count,
        coalesce(offense.row_count, 0) as offense_row_count,
        coalesce(offense.record_count, 0) as offense_record_count
    from public.arrest as a
    inner join public.reached_record as reached
        on
            reached.table_name = 'public.arrest'
            and a.id = reached.row_id
            and reached.published
    left join charge_measure as charge
        on a.id = charge.arrest_id
    left join offense_measure as offense
        on a.id = offense.arrest_id
),

officer_link as (
    select
        link.arrest_id,
        link.agency_personnel_id,
        ap.agency_id
    from public.arrest_agency_personnel as link
    inner join public.reached_record as link_reached
        on
            link_reached.table_name = 'public.arrest_agency_personnel'
            and link.id = link_reached.row_id
            and link_reached.published
    inner join public.agency_personnel as ap
        on link.agency_personnel_id = ap.id
    inner join public.reached_record as ap_reached
        on
            ap_reached.table_name = 'public.agency_personnel'
            and ap.id = ap_reached.row_id
            and ap_reached.published
),

scope_arrest as (
    select
        am.agency_id,
        null::text as agency_personnel_id,
        am.arrest_date,
        am.source_row_count,
        am.charge_row_count,
        am.charge_record_count,
        am.offense_row_count,
        am.offense_record_count,
        not exists (
            select 1
            from officer_link as ol
            where ol.arrest_id = am.arrest_id
        ) as without_officer
    from arrest_measure as am
    union all
    select
        ol.agency_id,
        ol.agency_personnel_id,
        am.arrest_date,
        am.source_row_count,
        am.charge_row_count,
        am.charge_record_count,
        am.offense_row_count,
        am.offense_record_count,
        null::boolean as without_officer
    from officer_link as ol
    inner join arrest_measure as am
        on ol.arrest_id = am.arrest_id
)

select
    agency_id,
    agency_personnel_id,
    to_char(min(arrest_date), 'YYYY-MM') as first_month,
    to_char(max(arrest_date), 'YYYY-MM') as last_month,
    count(*)::integer as arrest_count,
    sum(source_row_count)::integer as source_arrest_row_count,
    sum(charge_row_count)::integer as charge_row_count,
    sum(charge_record_count)::integer as distinct_charge_record_count,
    (
        count(*) filter (where charge_row_count > 0)
    )::integer as arrest_with_charge_count,
    (
        count(*) filter (where charge_row_count = 0)
    )::integer as arrest_without_charge_count,
    sum(offense_row_count)::integer as offense_row_count,
    sum(offense_record_count)::integer as distinct_offense_record_count,
    (
        count(*) filter (where offense_row_count > 0)
    )::integer as arrest_with_offense_count,
    case
        when agency_personnel_id is null
            then (count(*) filter (where without_officer))::integer
    end as arrest_without_officer_count
from scope_arrest
group by agency_id, agency_personnel_id
with no data;

create unique index site_arrest_coverage_scope_idx
on public.site_arrest_coverage (
    agency_id, agency_personnel_id
) nulls not distinct;

-- The refresh of 20261123200000_site_page_views.sql, unchanged except that
-- step 4 also refreshes site_arrest_coverage, which reads only tables and
-- reached_record.
-- The one site refresh (publish-from-selected-agencies, design "The refresh"
-- and "The walk"), in one transaction:
-- 1. Replace the site_refresh row with (clock_timestamp(), as_of).
-- 2. meta.check_graph().
-- 3. Truncate and fill reached_record, then analyze it. The walk runs twice:
--    from every federal_agency row and every selected_agency(as_of) row with
--    published true, then from every aged_out_agency(as_of) row with
--    published false. Each pass inserts its roots, then follows each
--    meta.approved_edge row between different tables in distance order, then
--    climbs each reference self-reference to the row with no parent. Every
--    insert skips rows already in reached_record, so a row reached by both
--    passes keeps published true. A key with a null column reaches nothing.
--    Each edge inserts its rows in row_id order, so they enter the primary
--    key index in key order. work_mem keeps the walk's and the views' sorts
--    and hashes in memory.
-- 4. Refresh every materialized view, each after every view it reads,
--    site_annotation last. Raise when two page_path rows claim one path, or
--    when a page_path row has no path, naming them.
-- 5. assert_site_projections().
-- 6. Return refreshed_at.
-- If any step raises, the transaction rolls back and the previous
-- projections, site_refresh row and reached_record stay. data up does not
-- call this; the website build does.
create or replace function public.refresh_site_projections(as_of date)
returns timestamptz
language plpgsql
set work_mem = '256MB'
as $$
declare
    refresh_time timestamptz := clock_timestamp();
    pass_published boolean;
    edge record;
    from_key text;
    to_key text;
    join_condition text;
    duplicate_detail text;
    pathless text;
begin
    delete from public.site_refresh;
    insert into public.site_refresh (refreshed_at, as_of)
    values (refresh_time, refresh_site_projections.as_of);

    perform meta.check_graph();

    truncate public.reached_record;

    foreach pass_published in array array[true, false] loop
        if pass_published then
            insert into public.reached_record (table_name, row_id, published)
            select 'public.federal_agency', fa.id::text, true
            from public.federal_agency as fa;

            insert into public.reached_record (table_name, row_id, published)
            select distinct 'public.agency', selected.id::text, true
            from public.selected_agency(refresh_site_projections.as_of)
                as selected;
        else
            insert into public.reached_record (table_name, row_id, published)
            select distinct 'public.agency', aged.id::text, false
            from public.aged_out_agency(refresh_site_projections.as_of)
                as aged
            where not exists (
                select 1
                from public.reached_record as present
                where
                    present.table_name = 'public.agency'
                    and present.row_id = aged.id::text
            );
        end if;

        for edge in
            select approved.*
            from meta.approved_edge as approved
            where approved.from_table <> approved.to_table
            order by
                approved.distance,
                approved.constraint_name,
                approved.key_table
        loop
            from_key := (
                select attribute.attname
                from pg_catalog.pg_constraint as pk
                inner join pg_catalog.pg_attribute as attribute
                    on
                        pk.conrelid = attribute.attrelid
                        and pk.conkey[1] = attribute.attnum
                where
                    pk.conrelid = edge.from_table::regclass
                    and pk.contype = 'p'
            );
            to_key := (
                select attribute.attname
                from pg_catalog.pg_constraint as pk
                inner join pg_catalog.pg_attribute as attribute
                    on
                        pk.conrelid = attribute.attrelid
                        and pk.conkey[1] = attribute.attnum
                where
                    pk.conrelid = edge.to_table::regclass
                    and pk.contype = 'p'
            );
            -- key_table is from_table: the source row holds the key and
            -- references the target. key_table is to_table: the target row
            -- holds the key and references the source.
            join_condition := (
                select string_agg(
                    case
                        when edge.key_table = edge.from_table
                            then format(
                                'target.%I = source.%I',
                                pair.referenced_column, pair.key_column
                            )
                        else format(
                            'target.%I = source.%I',
                            pair.key_column, pair.referenced_column
                        )
                    end,
                    ' and '
                    order by pair.position
                )
                from unnest(edge.key_columns, edge.referenced_columns)
                    with ordinality
                    as pair (key_column, referenced_column, position)
            );
            execute format(
                $walk$
                insert into public.reached_record (table_name, row_id, published)
                select distinct %1$L, target.%2$I::text, $1
                from %3$s as source
                inner join public.reached_record as reached
                    on
                        reached.table_name = %4$L
                        and reached.row_id = source.%5$I::text
                inner join %6$s as target on %7$s
                where not exists (
                    select 1
                    from public.reached_record as present
                    where
                        present.table_name = %1$L
                        and present.row_id = target.%2$I::text
                )
                order by 2
                $walk$,
                edge.to_table,
                to_key,
                edge.from_table::regclass,
                edge.from_table,
                from_key,
                edge.to_table::regclass,
                join_condition
            ) using pass_published;
        end loop;

        for edge in
            select approved.*
            from meta.approved_edge as approved
            where approved.from_table = approved.to_table
            order by approved.constraint_name, approved.key_table
        loop
            to_key := (
                select attribute.attname
                from pg_catalog.pg_constraint as pk
                inner join pg_catalog.pg_attribute as attribute
                    on
                        pk.conrelid = attribute.attrelid
                        and pk.conkey[1] = attribute.attnum
                where
                    pk.conrelid = edge.to_table::regclass
                    and pk.contype = 'p'
            );
            -- The child row holds the key and references its parent.
            join_condition := (
                select string_agg(
                    format(
                        'parent.%I = child.%I',
                        pair.referenced_column, pair.key_column
                    ),
                    ' and '
                    order by pair.position
                )
                from unnest(edge.key_columns, edge.referenced_columns)
                    with ordinality
                    as pair (key_column, referenced_column, position)
            );
            execute format(
                $climb$
                with recursive climb (row_key) as (
                    select child.%2$I
                    from %3$s as child
                    inner join public.reached_record as reached
                        on
                            reached.table_name = %1$L
                            and reached.row_id = child.%2$I::text
                    union
                    select parent.%2$I
                    from climb
                    inner join %3$s as child on climb.row_key = child.%2$I
                    inner join %3$s as parent on %4$s
                )
                insert into public.reached_record (table_name, row_id, published)
                select distinct %1$L, climb.row_key::text, $1
                from climb
                where not exists (
                    select 1
                    from public.reached_record as present
                    where
                        present.table_name = %1$L
                        and present.row_id = climb.row_key::text
                )
                $climb$,
                edge.to_table,
                to_key,
                edge.to_table::regclass,
                join_condition
            ) using pass_published;
        end loop;
    end loop;

    analyze public.reached_record;

    refresh materialized view public.site_agency_count;
    refresh materialized view public.site_federal_agency_count;
    refresh materialized view public.site_personnel_count;
    refresh materialized view public.site_location_count;
    refresh materialized view public.site_personnel_state_count;
    refresh materialized view public.site_agency_staff_other_civil_case;
    refresh materialized view public.site_arrest_coverage;
    begin
        refresh materialized view public.page_path;
    exception
        when unique_violation then
            get stacked diagnostics duplicate_detail = pg_exception_detail;
            raise exception 'Two pages claim one path: %', duplicate_detail;
    end;
    select string_agg(entity_kind || ' ' || entity_id, ', ' order by entity_id)
    into pathless
    from (
        select entity_kind, entity_id
        from public.page_path
        where path is null
        order by entity_id
        limit 5
    ) as offender;
    if pathless is not null then
        raise exception 'page_path rows without a path: %', pathless;
    end if;
    refresh materialized view public.site_agency_page;
    refresh materialized view public.site_agency_phone;
    refresh materialized view public.site_location_page;
    refresh materialized view public.site_state_map;
    refresh materialized view public.site_personnel_page;
    refresh materialized view public.site_assignment;
    refresh materialized view public.site_personnel_listing;
    refresh materialized view public.site_report_page;
    refresh materialized view public.site_report_personnel;
    refresh materialized view public.site_report_archive_report;
    refresh materialized view public.site_report_archive_page;
    refresh materialized view public.site_civil_case_page;
    refresh materialized view public.site_civil_case_personnel;
    refresh materialized view public.site_federal_branch;
    refresh materialized view public.site_federal_agency_page;
    refresh materialized view public.site_civil_case_scope;
    refresh materialized view public.site_licensing_authority_page;
    refresh materialized view public.site_licensing_authority_count;
    refresh materialized view public.site_topic_page;
    refresh materialized view public.site_annotation;

    perform public.assert_site_projections();

    return refresh_time;
end;
$$;
