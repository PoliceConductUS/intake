-- The source namespace of each scope's arrests
-- (import-arrest-records, design D4; ADR 0050). Owner, 2026-12-27, asked
-- whether the arrest section names its source: "Yes, intake adds the source".
-- Owner, 2026-12-28, asked about the line "Source: {source} · Updated
-- {date}": "Source only".

-- The value site_arrest_coverage.source_namespace holds for a scope whose
-- arrests have the source namespaces given. A scope is an agency
-- (agency_personnel_id null) or one agency_personnel row. It returns the
-- namespace when the scope's arrests have exactly one. It raises, naming the
-- scope and the namespaces, when they have more than one, or when a field of
-- an arrest has none or an arrest has no field (a null in the list). No rule
-- says what a scope with two sources shows, so none is chosen here.
create function public.site_arrest_scope_source_namespace(
    agency_id text, agency_personnel_id text, source_namespaces text[]
)
returns text
language plpgsql
as $$
begin
    if cardinality(source_namespaces) = 1 and source_namespaces[1] is not null
    then
        return source_namespaces[1];
    end if;
    raise exception
        'site_arrest_coverage: the arrests of %agency % have the source namespaces %; the arrests of one scope must have exactly one source namespace',
        coalesce(
            'agency_personnel '
            || site_arrest_scope_source_namespace.agency_personnel_id
            || ' of ',
            ''
        ),
        site_arrest_scope_source_namespace.agency_id,
        array_to_string(source_namespaces, ', ', '(none)');
end;
$$;

-- site_arrest_coverage of
-- 20261227020000_arrests_without_beat_or_income_band.sql, unchanged except
-- for one column, on an agency's row and on an officer's row:
-- source_namespace: the one source namespace of the scope's arrests. The
-- source namespaces of an arrest are the source_namespace values of every
-- field in arrest.data_source_values; no field is chosen. The source
-- namespaces of a scope are the distinct values over all the scope's
-- arrests. A scope with exactly one has it in this column. With any other
-- number, site_arrest_scope_source_namespace raises and the refresh fails.
-- A database with no reached arrest has no scope, so its refresh succeeds.
-- A materialized view's query cannot be replaced, so the view is dropped and
-- created again; refresh_site_projections, which is not changed, fills it.
drop materialized view public.site_arrest_coverage;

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

-- The arrests with at least one incident that has a beat.
beat_arrest as (
    select distinct ai.arrest_id
    from public.arrest_incident as ai
    where ai.police_beat_id is not null
),

-- The arrests with at least one incident whose tract has an income estimate
-- in a band, as the income_band dimension of site_arrest_breakdown reads it.
income_band_arrest as (
    select distinct ai.arrest_id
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

-- The distinct source namespaces of each arrest's fields. An arrest with no
-- field, and a field with no source namespace, give a row with null.
arrest_source as (
    select distinct
        a.id as arrest_id,
        field.value ->> 'source_namespace' as source_namespace
    from public.arrest as a
    left join lateral jsonb_each(a.data_source_values) as field on true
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
        coalesce(offense.record_count, 0) as offense_record_count,
        with_beat.arrest_id is null as without_beat,
        with_income_band.arrest_id is null as without_income_band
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
    left join beat_arrest as with_beat
        on a.id = with_beat.arrest_id
    left join income_band_arrest as with_income_band
        on a.id = with_income_band.arrest_id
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
        am.arrest_id,
        am.arrest_date,
        am.source_row_count,
        am.charge_row_count,
        am.charge_record_count,
        am.offense_row_count,
        am.offense_record_count,
        am.without_beat,
        am.without_income_band,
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
        am.arrest_id,
        am.arrest_date,
        am.source_row_count,
        am.charge_row_count,
        am.charge_record_count,
        am.offense_row_count,
        am.offense_record_count,
        am.without_beat,
        am.without_income_band,
        null::boolean as without_officer
    from officer_link as ol
    inner join arrest_measure as am
        on ol.arrest_id = am.arrest_id
),

scope_source as (
    select
        sa.agency_id,
        sa.agency_personnel_id,
        array_agg(distinct src.source_namespace) as source_namespaces
    from scope_arrest as sa
    inner join arrest_source as src
        on sa.arrest_id = src.arrest_id
    group by sa.agency_id, sa.agency_personnel_id
),

scope_measure as (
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
        end as arrest_without_officer_count,
        (
            count(*) filter (where without_beat)
        )::integer as arrest_without_beat_count,
        (
            count(*) filter (where without_income_band)
        )::integer as arrest_without_income_band_count
    from scope_arrest
    group by agency_id, agency_personnel_id
)

select
    measure.agency_id,
    measure.agency_personnel_id,
    measure.first_month,
    measure.last_month,
    measure.arrest_count,
    measure.source_arrest_row_count,
    measure.charge_row_count,
    measure.distinct_charge_record_count,
    measure.arrest_with_charge_count,
    measure.arrest_without_charge_count,
    measure.offense_row_count,
    measure.distinct_offense_record_count,
    measure.arrest_with_offense_count,
    measure.arrest_without_officer_count,
    measure.arrest_without_beat_count,
    measure.arrest_without_income_band_count,
    public.site_arrest_scope_source_namespace(
        measure.agency_id, measure.agency_personnel_id, source.source_namespaces
    ) as source_namespace
from scope_measure as measure
inner join scope_source as source
    on
        measure.agency_id = source.agency_id
        and measure.agency_personnel_id
        is not distinct from source.agency_personnel_id
with no data;

create unique index site_arrest_coverage_scope_idx
on public.site_arrest_coverage (
    agency_id, agency_personnel_id
) nulls not distinct;
