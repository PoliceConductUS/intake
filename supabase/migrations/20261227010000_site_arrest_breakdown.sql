-- Arrest counts by dimension that the website build reads
-- (import-arrest-records, design D4; ADR 0050).

-- One row per scope, dimension and bucket with at least one reached arrest.
-- A scope is that of site_arrest_coverage: an agency (agency_personnel_id
-- null), or one agency_personnel row. It counts only arrests in
-- reached_record with published true, and the charge and incident rows of
-- those arrests. An officer's rows count the arrests linked through
-- arrest_agency_personnel with the role arresting, where the link and the
-- agency_personnel row are both in reached_record with published true. An
-- agency's rows count all the agency's arrests and are not sums of officer
-- rows.
-- dimension and bucket:
--   year               arrest_date as YYYY
--   month              arrest_date as YYYY-MM
--   iso_week           arrest_date as its ISO year and week, 2024-W03
--   day_of_week        arrest_date as Sun, Mon, Tue, Wed, Thu, Fri or Sat
--   hour               arrest_time as its hour, 00 to 23
--   source_district    arrest.source_district
--   arrest_beat        arrest_incident.police_beat_id
--   beat_status        arrest_incident.beat_status
--   residential_tract  arrest_incident.residential_tract_geoid
--   income_band        household_income_band.id of the band that holds the
--                      census_tract_household_income estimate of an
--                      incident's tract: at or above lower_limit and below
--                      upper_limit, where a null upper_limit is no limit
--   charge_code        arrest_charge.charge_code
--   charge_level       arrest_charge.charge_level
-- An arrest counts once in each bucket that it or any of its incidents or
-- charges has (owner, 2026-12-27: "Once in each beat"). So an arrest with
-- incidents in two beats is in both beats' rows, and the rows of one
-- dimension can sum to more than the scope's arrest_count in
-- site_arrest_coverage. An arrest with no value in a dimension is in no row
-- of that dimension (owner, 2026-12-26: "missing data is skipped and an
-- annotation is added"): no bucket stands for a missing value.
-- arrest_count: distinct arrests in the bucket.
-- charge_row_count, distinct_charge_record_count: in the charge_code and
-- charge_level dimensions, the charge rows with that code or level and the
-- distinct (charge_code, charge_literal, charge_level) of them within each
-- arrest, summed. In every other dimension, all the charge rows of the
-- bucket's arrests, as in site_arrest_coverage.
create materialized view public.site_arrest_breakdown as
with charge_record as (
    select
        ac.arrest_id,
        ac.charge_code,
        ac.charge_level,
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

arrest_measure as (
    select
        a.id as arrest_id,
        a.agency_id,
        a.arrest_date,
        a.arrest_time,
        a.source_district,
        coalesce(charge.row_count, 0) as charge_row_count,
        coalesce(charge.record_count, 0) as charge_record_count
    from public.arrest as a
    inner join public.reached_record as reached
        on
            reached.table_name = 'public.arrest'
            and a.id = reached.row_id
            and reached.published
    left join charge_measure as charge
        on a.id = charge.arrest_id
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
    where link.role = 'arresting'
),

scope_arrest as (
    select
        am.agency_id,
        null::text as agency_personnel_id,
        am.arrest_id
    from arrest_measure as am
    union all
    select
        ol.agency_id,
        ol.agency_personnel_id,
        ol.arrest_id
    from officer_link as ol
),

-- One row per arrest and value of a dimension that comes from the arrest's
-- incidents, however many of its incidents have the value.
incident_bucket as (
    select distinct
        ai.arrest_id,
        'arrest_beat' as dimension,
        ai.police_beat_id as bucket
    from public.arrest_incident as ai
    where ai.police_beat_id is not null
    union all
    select distinct
        ai.arrest_id,
        'beat_status' as dimension,
        ai.beat_status as bucket
    from public.arrest_incident as ai
    union all
    select distinct
        ai.arrest_id,
        'residential_tract' as dimension,
        ai.residential_tract_geoid as bucket
    from public.arrest_incident as ai
    where ai.residential_tract_geoid is not null
    union all
    select distinct
        ai.arrest_id,
        'income_band' as dimension,
        band.id as bucket
    from public.arrest_incident as ai
    inner join public.census_tract_household_income as income
        on ai.residential_tract_geoid = income.tract_geoid
    inner join public.household_income_band as band
        on
            income.estimate >= band.lower_limit
            and (
                band.upper_limit is null
                or income.estimate < band.upper_limit
            )
),

arrest_bucket as (
    select
        am.arrest_id,
        'year' as dimension,
        to_char(am.arrest_date, 'YYYY') as bucket,
        am.charge_row_count,
        am.charge_record_count
    from arrest_measure as am
    union all
    select
        am.arrest_id,
        'month' as dimension,
        to_char(am.arrest_date, 'YYYY-MM') as bucket,
        am.charge_row_count,
        am.charge_record_count
    from arrest_measure as am
    union all
    select
        am.arrest_id,
        'iso_week' as dimension,
        to_char(am.arrest_date, 'IYYY-"W"IW') as bucket,
        am.charge_row_count,
        am.charge_record_count
    from arrest_measure as am
    union all
    select
        am.arrest_id,
        'day_of_week' as dimension,
        to_char(am.arrest_date, 'Dy') as bucket,
        am.charge_row_count,
        am.charge_record_count
    from arrest_measure as am
    union all
    select
        am.arrest_id,
        'hour' as dimension,
        to_char(am.arrest_time, 'HH24') as bucket,
        am.charge_row_count,
        am.charge_record_count
    from arrest_measure as am
    where am.arrest_time is not null
    union all
    select
        am.arrest_id,
        'source_district' as dimension,
        am.source_district as bucket,
        am.charge_row_count,
        am.charge_record_count
    from arrest_measure as am
    where am.source_district is not null
    union all
    select
        am.arrest_id,
        ib.dimension,
        ib.bucket,
        am.charge_row_count,
        am.charge_record_count
    from incident_bucket as ib
    inner join arrest_measure as am
        on ib.arrest_id = am.arrest_id
    union all
    select
        am.arrest_id,
        'charge_code' as dimension,
        cr.charge_code as bucket,
        sum(cr.row_count) as charge_row_count,
        count(*) as charge_record_count
    from charge_record as cr
    inner join arrest_measure as am
        on cr.arrest_id = am.arrest_id
    group by am.arrest_id, cr.charge_code
    union all
    select
        am.arrest_id,
        'charge_level' as dimension,
        cr.charge_level as bucket,
        sum(cr.row_count) as charge_row_count,
        count(*) as charge_record_count
    from charge_record as cr
    inner join arrest_measure as am
        on cr.arrest_id = am.arrest_id
    group by am.arrest_id, cr.charge_level
)

select
    sa.agency_id,
    sa.agency_personnel_id,
    ab.dimension,
    ab.bucket,
    count(*)::integer as arrest_count,
    sum(ab.charge_row_count)::integer as charge_row_count,
    sum(ab.charge_record_count)::integer as distinct_charge_record_count
from scope_arrest as sa
inner join arrest_bucket as ab
    on sa.arrest_id = ab.arrest_id
group by sa.agency_id, sa.agency_personnel_id, ab.dimension, ab.bucket
with no data;

create unique index site_arrest_breakdown_scope_bucket_idx
on public.site_arrest_breakdown (
    agency_id, agency_personnel_id, dimension, bucket
) nulls not distinct;

-- The refresh of 20261225100000_site_arrest_coverage.sql, unchanged except
-- that step 4 also refreshes site_arrest_breakdown, which reads only tables
-- and reached_record.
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
    refresh materialized view public.site_arrest_breakdown;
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
