-- Officer roles on an arrest (link-arrests-by-badge, design decisions 4 and
-- 7; ADR 0051). One arrest_agency_personnel row is one officer in one role on
-- one arrest. The table is empty: no arrest has been imported.

-- role: the officer's role as the source's column names it. It is text with a
-- check, like the checked text columns of 20261225010000_arrest_records.sql.
-- The unique key gains role, so an officer with three roles on one arrest has
-- three rows.
-- source_officer_name: null when the source gives no name, as for a booking
-- officer; its not-blank check stays.
alter table public.arrest_agency_personnel
add column role text not null constraint arrest_agency_personnel_role_check
check (role in ('arresting', 'assisting', 'transporting', 'booking')),
drop constraint arrest_agency_personnel_arrest_id_agency_personnel_id_key,
add constraint arrest_agency_personnel_arrest_id_agency_personnel_id_role_key
unique (arrest_id, agency_personnel_id, role),
alter column source_officer_name drop not null;

-- site_arrest_coverage of 20261225100000_site_arrest_coverage.sql, unchanged
-- except that officer_link reads only the links with role arresting. So an
-- officer's row counts the arrests where the officer is the arresting
-- officer, and arrest_without_officer_count counts the agency's arrests with
-- no arresting link. A materialized view's query cannot be replaced, so the
-- view is dropped and created again; refresh_site_projections fills it.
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
    where link.role = 'arresting'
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
