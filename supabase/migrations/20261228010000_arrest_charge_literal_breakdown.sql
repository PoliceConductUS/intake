-- Arrest counts by charge text in site_arrest_breakdown
-- (import-arrest-records, design D4; ADR 0050).

-- Owner, 2026-12-28, asked how the charge tables of an officer's page read:
-- "keep it as text (as it was before) and standardization will happen later".
-- The view of 20261227010000_site_arrest_breakdown.sql, unchanged except for
-- one more dimension:
--   charge_literal     arrest_charge.charge_literal, as stored: no letter
--                      case is changed, no space is removed and no two
--                      spellings are one bucket
-- Its counts follow the rules of the charge_code dimension. arrest_count:
-- distinct arrests with a charge row that has the text. charge_row_count,
-- distinct_charge_record_count: the charge rows with that text and the
-- distinct (charge_code, charge_literal, charge_level) of them within each
-- arrest, summed. An arrest counts once in each text that its charge rows
-- have, and an arrest with no charge row is in no row of the dimension.
-- The charge_code dimension and every other dimension stay as they are.
-- A materialized view's query cannot be replaced, so the view is dropped and
-- created again; refresh_site_projections, which is not changed, fills it.
drop materialized view public.site_arrest_breakdown;

create materialized view public.site_arrest_breakdown as
with charge_record as (
    select
        ac.arrest_id,
        ac.charge_code,
        ac.charge_literal,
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
        'charge_literal' as dimension,
        cr.charge_literal as bucket,
        sum(cr.row_count) as charge_row_count,
        count(*) as charge_record_count
    from charge_record as cr
    inner join arrest_measure as am
        on cr.arrest_id = am.arrest_id
    group by am.arrest_id, cr.charge_literal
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
