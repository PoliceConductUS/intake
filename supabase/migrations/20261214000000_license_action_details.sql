-- One design for license actions (source-set-labels, design "One design for
-- license actions"): every action a licensing authority takes on a license is
-- a license_action row in all states. license_action gains the case number,
-- document and decision details Minnesota POST publishes; discipline and
-- discipline_agency_personnel are dropped. The page views count license actions
-- labeled "Adverse Action" (adverse_action_count) in place of discipline rows.
-- Minnesota writes one license action on each Minnesota license the person
-- holds, so the counts and the licensing authority list take a license action
-- with a case number once per person: its copies on the person's licenses
-- match in every published field. A materialized view's
-- query cannot change in place, so this drops every view that reads
-- discipline or one of those views, by name and without cascade, and creates
-- them again as in 20261209000000_federal_topic_page_path.sql with only the
-- counts changed. refresh_site_projections(as_of) refreshes them by name and
-- is unchanged.

drop materialized view
public.site_annotation,
public.site_topic_page,
public.site_licensing_authority_count,
public.site_licensing_authority_page,
public.site_civil_case_scope,
public.site_federal_agency_page,
public.site_federal_branch,
public.site_civil_case_personnel,
public.site_report_personnel,
public.site_personnel_listing,
public.site_assignment,
public.site_personnel_page,
public.site_state_map,
public.site_location_page,
public.site_agency_phone,
public.site_agency_page;

alter table public.license_action
    add column case_number text,
    add column document_url text,
    add column end_date date,
    add column allegation text,
    add column violation text,
    add column finding text,
    add column chief_action text,
    add column sanction text,
    add constraint license_action_details_not_blank check (
        char_length(btrim(case_number)) > 0
        and char_length(btrim(document_url)) > 0
        and char_length(btrim(allegation)) > 0
        and char_length(btrim(violation)) > 0
        and char_length(btrim(finding)) > 0
        and char_length(btrim(chief_action)) > 0
        and char_length(btrim(sanction)) > 0
    );

comment on column public.license_action.case_number is
'The license action''s case number as the source publishes it.';
comment on column public.license_action.document_url is
'The document the source links for the license action; null when the source links a document that belongs to another license action or the document could not be downloaded.';
comment on column public.license_action.end_date is
'The date the license action ends, as the source publishes it.';

delete from meta.approved_edge
where from_table in ('public.discipline', 'public.discipline_agency_personnel')
   or to_table in ('public.discipline', 'public.discipline_agency_personnel');

delete from meta.catalog
where table_name in ('discipline', 'discipline_agency_personnel');

drop table public.discipline_agency_personnel;
drop table public.discipline;

-- Agency pages: the published agency rows of page_path
-- (publish-from-selected-agencies, design "page_path"), with path,
-- state_path, state_code and lastmod from page_path. Counts: staff from
-- site_agency_count; report_count: distinct reviews linked through
-- review_personnel to the agency's agency_personnel rows; civil_case_count:
-- distinct civil cases linked to the agency's own agency_personnel rows.
create materialized view public.site_agency_page as
with report_counts as (
    select
        ap.agency_id,
        count(distinct rp.review_id)::integer as report_count
    from public.agency_personnel as ap
    inner join public.review_personnel as rp
        on ap.id = rp.agency_personnel_id
    group by ap.agency_id
),

civil_case_counts as (
    select
        ap.agency_id,
        count(distinct ccp.civil_case_id)::integer as civil_case_count
    from public.agency_personnel as ap
    inner join public.civil_case_personnel as ccp
        on ap.id = ccp.agency_personnel_id
    group by ap.agency_id
)

select
    a.id as agency_id,
    a.slug,
    a.name,
    a.status,
    a.status_date,
    a.address,
    a.city,
    a.state,
    a.zip_code,
    a.contact_name,
    a.contact_email,
    a.latitude,
    a.longitude,
    a.created_at,
    a.updated_at,
    place_lp.path as place_path,
    place_lp.display_name as place_name,
    place_lp.segment as place_segment,
    area_lp.path as area_path,
    area_lp.display_name as area_name,
    area_lp.segment as area_segment,
    page.state_path,
    state_lp.display_name as state_name,
    state_lp.segment as state_segment,
    page.state_code,
    fa.id as federal_agency_id,
    fa.name as federal_agency_name,
    counts.personnel_count,
    counts.current_personnel_count,
    counts.former_personnel_count,
    counts.unknown_personnel_count,
    counts.assignment_count,
    page.lastmod,
    page.path,
    '/federal/' || fa.slug || '/' as federal_agency_path,
    coalesce(report_counts.report_count, 0) as report_count,
    coalesce(civil_case_counts.civil_case_count, 0) as civil_case_count
from public.page_path as page
inner join public.agency as a on page.entity_id = a.id
inner join public.location_path as place_lp
    on a.location_path_id = place_lp.location_path_id
inner join public.location_path as area_lp
    on place_lp.parent_location_path_id = area_lp.location_path_id
inner join public.location_path as state_lp
    on area_lp.parent_location_path_id = state_lp.location_path_id
inner join public.site_agency_count as counts on a.id = counts.agency_id
left join public.federal_agency as fa on a.parent_federal_agency_id = fa.id
left join report_counts on a.id = report_counts.agency_id
left join civil_case_counts on a.id = civil_case_counts.agency_id
where page.page_type = 'agency' and page.status = 'published'
with no data;

create unique index site_agency_page_path_idx on public.site_agency_page (path);
create unique index site_agency_page_agency_id_idx
on public.site_agency_page (agency_id);
create index site_agency_page_place_path_idx
on public.site_agency_page (place_path);
create index site_agency_page_area_path_idx
on public.site_agency_page (area_path);
create index site_agency_page_state_path_idx
on public.site_agency_page (state_path);
create index site_agency_page_federal_agency_path_idx
on public.site_agency_page (federal_agency_path);

-- Phone numbers of agencies with a page.
create materialized view public.site_agency_phone as
select
    phone.id as agency_phone_number_id,
    phone.agency_id,
    agency_page.path as agency_path,
    phone.phone_number,
    phone.description
from public.agency_phone_numbers as phone
inner join public.site_agency_page as agency_page
    on phone.agency_id = agency_page.agency_id
with no data;

create unique index site_agency_phone_id_idx
on public.site_agency_phone (agency_phone_number_id);
create index site_agency_phone_agency_path_idx
on public.site_agency_phone (agency_path);

-- State, area and place pages: the published location rows of page_path
-- (publish-from-selected-agencies, design "page_path"), each a location that
-- contains an agency page, with path, state_path, state_code and lastmod from
-- page_path. Counts come from site_location_count. child_count: child
-- location pages (state, area) or agency pages (place). The one-child
-- shortcut: only_child_* names the single agency page when agency_count is
-- 1, else the single child place page of an area with one child place, else
-- is null. Map point and bounds come from the stored centroid and bbox; a
-- location without them has none. area_* is the row itself for an area and
-- its parent for a place.
create materialized view public.site_location_page as
with location_agency as (
    select
        ancestor.ancestor_location_path_id as location_path_id,
        count(*) as agency_page_count,
        (array_agg(agency_page.path))[1] as first_agency_path,
        (array_agg(agency_page.name))[1] as first_agency_name,
        (array_agg(agency_page.place_name))[1] as first_agency_place_name
    from public.site_agency_page as agency_page
    inner join public.agency as a on agency_page.agency_id = a.id
    inner join public.site_location_ancestor as ancestor
        on a.location_path_id = ancestor.location_path_id
    group by ancestor.ancestor_location_path_id
),

child_location as (
    select
        lp.parent_location_path_id as location_path_id,
        count(*) as child_count,
        (array_agg(lp.path))[1] as first_child_path,
        (array_agg(lp.display_name))[1] as first_child_name
    from location_agency
    inner join public.location_path as lp
        on location_agency.location_path_id = lp.location_path_id
    where lp.parent_location_path_id is not null
    group by lp.parent_location_path_id
)

select
    page.path,
    lp.location_path_id,
    lp.level,
    lp.display_name,
    lp.segment,
    parent_lp.path as parent_path,
    lp.parent_location_path_id,
    page.state_path,
    location_state.state_name,
    location_state.state_segment,
    page.state_code,
    area_lp.path as area_path,
    area_lp.display_name as area_name,
    area_lp.segment as area_segment,
    counts.agency_count,
    counts.current_personnel_count,
    counts.report_count,
    counts.civil_case_count,
    page.lastmod,
    case
        when lp.level = 'place' then location_agency.agency_page_count
        else coalesce(child_location.child_count, 0)
    end::integer as child_count,
    case
        when location_agency.agency_page_count = 1
            then location_agency.first_agency_path
        when lp.level = 'administrative_area' and child_location.child_count = 1
            then child_location.first_child_path
    end as only_child_path,
    case
        when location_agency.agency_page_count = 1
            then location_agency.first_agency_name
        when lp.level = 'administrative_area' and child_location.child_count = 1
            then child_location.first_child_name
    end as only_child_name,
    case
        when location_agency.agency_page_count = 1 then 'agency'
        when
            lp.level = 'administrative_area' and child_location.child_count = 1
            then 'place'
    end as only_child_level,
    case
        when location_agency.agency_page_count = 1
            then location_agency.first_agency_place_name
    end as only_child_place_name,
    st_y(lp.centroid::geometry) as map_latitude,
    st_x(lp.centroid::geometry) as map_longitude,
    st_ymin(lp.bbox) as map_min_latitude,
    st_xmin(lp.bbox) as map_min_longitude,
    st_ymax(lp.bbox) as map_max_latitude,
    st_xmax(lp.bbox) as map_max_longitude
from public.page_path as page
inner join public.location_path as lp
    on page.entity_id = lp.location_path_id
inner join location_agency
    on lp.location_path_id = location_agency.location_path_id
inner join public.site_location_count as counts
    on lp.location_path_id = counts.location_path_id
left join public.location_path as parent_lp
    on lp.parent_location_path_id = parent_lp.location_path_id
left join public.site_location_state as location_state
    on lp.location_path_id = location_state.location_path_id
left join public.location_path as area_lp
    on
        area_lp.level = 'administrative_area'
        and area_lp.location_path_id = case
            when lp.level = 'administrative_area' then lp.location_path_id
            when lp.level = 'place' then lp.parent_location_path_id
        end
left join child_location
    on lp.location_path_id = child_location.location_path_id
where page.page_type = 'location' and page.status = 'published'
with no data;

create unique index site_location_page_path_idx
on public.site_location_page (path);
create unique index site_location_page_location_path_id_idx
on public.site_location_page (location_path_id);
create index site_location_page_parent_path_idx
on public.site_location_page (parent_path);
create index site_location_page_state_path_idx
on public.site_location_page (state_path);

-- The home and /personnel/ state maps: one row per state with an agency page
-- (owner, 2026-11-22).
create materialized view public.site_state_map as
select
    location_page.state_code,
    location_page.path,
    location_page.display_name,
    location_page.agency_count,
    coalesce(state_count.listed_personnel_count, 0) as listed_personnel_count
from public.site_location_page as location_page
left join public.site_personnel_state_count as state_count
    on location_page.location_path_id = state_count.state_location_path_id
where location_page.level = 'state'
with no data;

create unique index site_state_map_path_idx on public.site_state_map (path);
create unique index site_state_map_state_code_idx
on public.site_state_map (state_code);

-- Personnel pages: every person with at least one agency_personnel row
-- (design.md D7), with path, state_path, state_code and lastmod from the
-- person's page_path row of either status (publish-from-selected-agencies,
-- design "page_path"); they are null for a person not in reached_record.
-- Routes and links filter through page_path. One row holds everything
-- the personnel page container renders: names, the headline assignment (the
-- D12 rule, below), the schema.org worksFor agency (only when the headline is
-- Current), counts, the page title and description (the website's former
-- wording, moved), the state of the headline agency and lastmod.
-- Headline rule (design.md D12): Current when the person has a Current row
-- (the latest-started Current row); else Recorded when the person has an
-- Unknown row (the latest-started row); else Most recent (the row with the
-- latest end date, then the latest start date). Dates are the stored column,
-- or the data_source_values effective value when the column is null and the
-- value is a real YYYY-MM-DD date. An absent start date sorts first; ties go
-- to the greatest id.
-- Counts: agency_count (distinct agencies of the person's rows),
-- report_count (distinct reviews linked to them), civil_case_count and
-- open_civil_case_count (site_personnel_count), adverse_action_count
-- (license actions on the person's licenses labeled "Adverse Action").
-- assignment is materialized so employment_status runs once per row.
create materialized view public.site_personnel_page as
with assignment as materialized (
    select
        ap.id as agency_personnel_id,
        ap.personnel_id,
        ap.agency_id,
        ap.title,
        ap.badge_number,
        employment.employment_status,
        coalesce(
            ap.start_date,
            case
                when
                    ap.data_source_values -> 'start_date' ->> 'effective_value'
                    ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                    and pg_input_is_valid(
                        ap.data_source_values
                        -> 'start_date' ->> 'effective_value',
                        'date'
                    )
                    then
                        (
                            ap.data_source_values
                            -> 'start_date' ->> 'effective_value'
                        )::date
            end
        ) as start_date,
        coalesce(
            ap.end_date,
            case
                when
                    ap.data_source_values -> 'end_date' ->> 'effective_value'
                    ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                    and pg_input_is_valid(
                        ap.data_source_values
                        -> 'end_date' ->> 'effective_value',
                        'date'
                    )
                    then
                        (
                            ap.data_source_values
                            -> 'end_date' ->> 'effective_value'
                        )::date
            end
        ) as end_date
    from public.agency_personnel as ap
    inner join public.site_agency_personnel_employment as employment
        on ap.id = employment.agency_personnel_id
),

person_assignment as (
    select
        agency_personnel_id,
        personnel_id,
        agency_id,
        title,
        badge_number,
        employment_status,
        start_date,
        end_date,
        case
            when
                bool_or(employment_status = 'Current')
                    over (partition by personnel_id)
                then 'Current'
            when
                bool_or(employment_status = 'Unknown')
                    over (partition by personnel_id)
                then 'Recorded'
            else 'Most recent'
        end as headline_basis
    from assignment
),

headline as (
    select distinct on (personnel_id)
        personnel_id,
        agency_personnel_id,
        agency_id,
        title,
        badge_number,
        employment_status,
        end_date,
        headline_basis
    from person_assignment
    order by
        personnel_id asc,
        (headline_basis <> 'Current' or employment_status = 'Current') desc,
        (
            case when headline_basis = 'Most recent' then end_date end
        ) desc nulls last,
        start_date desc nulls last,
        agency_personnel_id desc
),

person_summary as (
    select
        ap.personnel_id,
        count(distinct ap.agency_id)::integer as agency_count,
        count(distinct rp.review_id)::integer as report_count
    from public.agency_personnel as ap
    left join public.review_personnel as rp on ap.id = rp.agency_personnel_id
    group by ap.personnel_id
),

adverse_action_counts as (
    select
        l.personnel_id,
        count(distinct case
            when action.case_number is null then action.id
            else row(action.action, action.action_date, action.end_date, action.case_number,
            action.document_url, action.allegation, action.violation, action.finding,
            action.chief_action, action.sanction)::text
        end)::integer as adverse_action_count
    from public.license_action as action
    inner join public.license as l on action.license_id = l.id
    where action.labels @> '[{"text": "Adverse Action"}]'
    group by l.personnel_id
),

page as (
    select
        p.id as personnel_id,
        p.slug,
        p.prefix,
        p.first_name,
        p.middle_name,
        p.last_name,
        p.suffix,
        p.deceased_on,
        p.deceased_message,
        headline.agency_personnel_id as headline_agency_personnel_id,
        headline.agency_id as headline_agency_id,
        headline_agency.name as headline_agency_name,
        headline_agency_page.path as headline_agency_path,
        headline.title as headline_title,
        headline.badge_number as headline_badge_number,
        headline.employment_status as headline_employment_status,
        headline.end_date as headline_end_date,
        headline.headline_basis,
        page_row.path,
        page_row.state_path,
        page_row.state_code,
        page_row.lastmod,
        person_summary.agency_count,
        person_summary.report_count,
        counts.civil_case_count,
        counts.open_civil_case_count,
        concat_ws(
            ' ', p.prefix, p.first_name, p.middle_name, p.last_name, p.suffix
        ) as full_name,
        coalesce(adverse_action_counts.adverse_action_count, 0) as adverse_action_count
    from headline
    inner join public.personnel as p on headline.personnel_id = p.id
    inner join public.agency as headline_agency
        on headline.agency_id = headline_agency.id
    inner join person_summary on p.id = person_summary.personnel_id
    inner join public.site_personnel_count as counts
        on p.id = counts.personnel_id
    left join public.site_agency_page as headline_agency_page
        on headline.agency_id = headline_agency_page.agency_id
    left join adverse_action_counts on p.id = adverse_action_counts.personnel_id
    left join public.page_path as page_row
        on
            page_row.entity_kind = 'Personnel'
            and p.id = page_row.entity_id
            and page_row.page_type = 'personnel'
)

select
    personnel_id,
    slug,
    prefix,
    first_name,
    middle_name,
    last_name,
    suffix,
    full_name,
    deceased_on,
    deceased_message,
    headline_agency_personnel_id,
    headline_agency_id,
    headline_agency_name,
    headline_agency_path,
    headline_title,
    headline_badge_number,
    headline_employment_status,
    headline_end_date,
    headline_basis,
    state_path,
    state_code,
    agency_count,
    report_count,
    civil_case_count,
    open_civil_case_count,
    adverse_action_count,
    lastmod,
    path,
    case
        when headline_basis = 'Current'
            then headline_agency_name
    end as works_for_agency_name,
    case
        when headline_basis = 'Current'
            then headline_agency_path
    end as works_for_agency_path,
    case when deceased_on is not null then 'Deceased: ' else '' end
    || 'Personnel '
    || full_name
    || ' | '
    || case headline_basis
        when 'Current' then headline_agency_name
        when 'Most recent' then 'Most recent: ' || headline_agency_name
        else 'Recorded: ' || headline_agency_name
    end
    || ' | PoliceConduct.org' as page_title,
    case
        when deceased_on is not null
            then
                full_name
                || ' personnel profile with agency assignments, public'
                || ' reports, and civil litigation records'
                || '; reported deceased on '
                || to_char(deceased_on, 'Mon FMDD, YYYY')
                || '.'
        else
            full_name
            || ' personnel profile with '
            || case headline_basis
                when 'Current' then 'current agency'
                when 'Most recent' then 'most recent agency'
                else 'recorded agency'
            end
            || ' '
            || headline_agency_name
            || case
                when
                    headline_basis <> 'Current'
                    and headline_employment_status = 'Former'
                    and headline_end_date is not null
                    then
                        ' (assignment ended '
                        || to_char(headline_end_date, 'Mon FMDD, YYYY')
                        || ')'
                else ''
            end
            || ', agency assignments, public reports, coverage, and civil'
            || ' litigation records.'
    end as page_description
from page
with no data;

create unique index site_personnel_page_path_idx
on public.site_personnel_page (path);
create unique index site_personnel_page_personnel_id_idx
on public.site_personnel_page (personnel_id);
create index site_personnel_page_headline_agency_path_idx
on public.site_personnel_page (headline_agency_path);

-- Every agency_personnel row, for the agency roster and the personnel
-- assignment table. agency_path is null when the agency has no page. The
-- person's report_count, civil_case_count and adverse_action_count are those of
-- site_personnel_page.
create materialized view public.site_assignment as
select
    ap.id as agency_personnel_id,
    ap.personnel_id,
    personnel_page.path as personnel_path,
    personnel_page.slug as personnel_slug,
    personnel_page.prefix,
    personnel_page.first_name,
    personnel_page.middle_name,
    personnel_page.last_name,
    personnel_page.suffix,
    personnel_page.full_name,
    ap.agency_id,
    a.name as agency_name,
    agency_page.path as agency_path,
    ap.title,
    ap.badge_number,
    ap.start_date,
    ap.end_date,
    employment.employment_status,
    personnel_page.report_count as person_report_count,
    personnel_page.civil_case_count as person_civil_case_count,
    personnel_page.adverse_action_count as person_adverse_action_count
from public.agency_personnel as ap
inner join public.agency as a on ap.agency_id = a.id
inner join public.site_agency_personnel_employment as employment
    on ap.id = employment.agency_personnel_id
inner join public.site_personnel_page as personnel_page
    on ap.personnel_id = personnel_page.personnel_id
left join public.site_agency_page as agency_page
    on ap.agency_id = agency_page.agency_id
with no data;

create unique index site_assignment_agency_personnel_id_idx
on public.site_assignment (agency_personnel_id);
create index site_assignment_personnel_path_idx
on public.site_assignment (personnel_path);
create index site_assignment_agency_path_idx
on public.site_assignment (agency_path);

-- People listed on /personnel/ (design.md D7; publish-from-selected-agencies,
-- design "Routes"): people with a published page_path row and a Current row at
-- an agency with a page. state_* is the state of the agency of the
-- latest-started such row (start_date descending, nulls last, then id
-- descending); the agency named for the person is the headline agency of
-- site_personnel_page.
create materialized view public.site_personnel_listing as
with latest_current_assignment as (
    select distinct on (ap.personnel_id)
        ap.personnel_id,
        ap.agency_id
    from public.agency_personnel as ap
    inner join public.site_agency_personnel_employment as employment
        on
            ap.id = employment.agency_personnel_id
            and employment.employment_status = 'Current'
    inner join public.site_agency_page as agency_page
        on ap.agency_id = agency_page.agency_id
    order by ap.personnel_id asc, ap.start_date desc nulls last, ap.id desc
)

select
    personnel_page.path,
    personnel_page.personnel_id,
    personnel_page.slug,
    personnel_page.first_name,
    personnel_page.last_name,
    personnel_page.suffix,
    personnel_page.full_name,
    personnel_page.headline_agency_name,
    personnel_page.headline_agency_path,
    agency_page.state_path,
    agency_page.state_code
from latest_current_assignment as latest
inner join public.site_agency_page as agency_page
    on latest.agency_id = agency_page.agency_id
inner join public.site_personnel_page as personnel_page
    on latest.personnel_id = personnel_page.personnel_id
inner join public.page_path as person_page
    on
        person_page.entity_kind = 'Personnel'
        and latest.personnel_id = person_page.entity_id
        and person_page.page_type = 'personnel'
        and person_page.status = 'published'
with no data;

create unique index site_personnel_listing_path_idx
on public.site_personnel_listing (path);
create index site_personnel_listing_state_path_idx
on public.site_personnel_listing (state_path);

-- Each review_personnel row of a report page, with the person and the
-- assignment's agency (agency_path null when the agency has no page).
create materialized view public.site_report_personnel as
select
    rp.id as review_personnel_id,
    report_page.path as report_path,
    report_page.review_id,
    report_page.title as report_title,
    report_page.incident_date,
    personnel_page.path as personnel_path,
    personnel_page.personnel_id,
    personnel_page.slug as personnel_slug,
    personnel_page.first_name,
    personnel_page.last_name,
    personnel_page.suffix,
    personnel_page.full_name,
    ap.title as assignment_title,
    ap.agency_id,
    a.name as agency_name,
    agency_page.path as agency_path
from public.review_personnel as rp
inner join public.site_report_page as report_page
    on rp.review_id = report_page.review_id
inner join public.agency_personnel as ap on rp.agency_personnel_id = ap.id
inner join public.agency as a on ap.agency_id = a.id
inner join public.site_personnel_page as personnel_page
    on ap.personnel_id = personnel_page.personnel_id
left join public.site_agency_page as agency_page
    on ap.agency_id = agency_page.agency_id
with no data;

create unique index site_report_personnel_id_idx
on public.site_report_personnel (review_personnel_id);
create index site_report_personnel_report_path_idx
on public.site_report_personnel (report_path);
create index site_report_personnel_personnel_path_idx
on public.site_report_personnel (personnel_path);
create index site_report_personnel_agency_path_idx
on public.site_report_personnel (agency_path);

-- Each civil_case_personnel row, with the person and the assignment's agency
-- (agency_path null when the agency has no page).
create materialized view public.site_civil_case_personnel as
select
    ccp.id as civil_case_personnel_id,
    case_page.path as civil_case_path,
    case_page.civil_case_id,
    case_page.title as civil_case_title,
    case_page.filed_date,
    case_page.date_terminated,
    personnel_page.path as personnel_path,
    personnel_page.personnel_id,
    personnel_page.slug as personnel_slug,
    personnel_page.first_name,
    personnel_page.last_name,
    personnel_page.suffix,
    personnel_page.full_name,
    ap.title as assignment_title,
    ap.agency_id,
    a.name as agency_name,
    agency_page.path as agency_path
from public.civil_case_personnel as ccp
inner join public.site_civil_case_page as case_page
    on ccp.civil_case_id = case_page.civil_case_id
inner join public.agency_personnel as ap on ccp.agency_personnel_id = ap.id
inner join public.agency as a on ap.agency_id = a.id
inner join public.site_personnel_page as personnel_page
    on ap.personnel_id = personnel_page.personnel_id
left join public.site_agency_page as agency_page
    on ap.agency_id = agency_page.agency_id
with no data;

create unique index site_civil_case_personnel_id_idx
on public.site_civil_case_personnel (civil_case_personnel_id);
create index site_civil_case_personnel_civil_case_path_idx
on public.site_civil_case_personnel (civil_case_path);
create index site_civil_case_personnel_personnel_path_idx
on public.site_civil_case_personnel (personnel_path);
create index site_civil_case_personnel_agency_path_idx
on public.site_civil_case_personnel (agency_path);

-- Federal agency branches: every agency with a parent_federal_agency_id
-- (publish-from-selected-agencies, design "Routes", /federal/{slug}/).
-- agency_path is null when the agency has no page. report_count and
-- civil_case_count: distinct reviews and civil cases linked to the branch's own
-- agency_personnel rows.
create materialized view public.site_federal_branch as
with branch_records as (
    select
        ap.agency_id,
        count(distinct rp.review_id)::integer as report_count,
        count(distinct ccp.civil_case_id)::integer as civil_case_count
    from public.agency_personnel as ap
    inner join public.agency as a on ap.agency_id = a.id
    left join public.review_personnel as rp on ap.id = rp.agency_personnel_id
    left join public.civil_case_personnel as ccp
        on ap.id = ccp.agency_personnel_id
    where a.parent_federal_agency_id is not null
    group by ap.agency_id
)

select
    a.id as agency_id,
    fa.id as federal_agency_id,
    agency_page.path as agency_path,
    a.name,
    a.address,
    a.state,
    place_lp.display_name as place_name,
    area_lp.display_name as area_name,
    counts.current_personnel_count,
    '/federal/' || fa.slug || '/' as federal_agency_path,
    coalesce(branch_records.report_count, 0) as report_count,
    coalesce(branch_records.civil_case_count, 0) as civil_case_count
from public.agency as a
inner join public.federal_agency as fa on a.parent_federal_agency_id = fa.id
inner join public.site_agency_count as counts on a.id = counts.agency_id
inner join public.location_path as place_lp
    on a.location_path_id = place_lp.location_path_id
left join public.location_path as area_lp
    on
        place_lp.parent_location_path_id = area_lp.location_path_id
        and area_lp.level = 'administrative_area'
left join public.site_agency_page as agency_page
    on a.id = agency_page.agency_id
left join branch_records on a.id = branch_records.agency_id
with no data;

create unique index site_federal_branch_agency_id_idx
on public.site_federal_branch (agency_id);
create index site_federal_branch_federal_agency_path_idx
on public.site_federal_branch (federal_agency_path);
create index site_federal_branch_agency_path_idx
on public.site_federal_branch (agency_path);

-- Federal agency pages: every federal_agency row, with path and lastmod from
-- its page_path row of either status (publish-from-selected-agencies, design
-- "page_path"). personnel_count and current_personnel_count from
-- site_federal_agency_count;
-- branch_count over its site_federal_branch rows; report_count and
-- civil_case_count over the reviews and civil cases in reached_record with
-- published true linked to its branches' agency_personnel rows, each counted
-- once, so each equals its reach-only list (design "Counts").
create materialized view public.site_federal_agency_page as
with branch_records as (
    select
        branch.federal_agency_id,
        count(distinct branch.agency_id)::integer as branch_count,
        count(distinct review_reached.row_id)::integer as report_count,
        count(distinct case_reached.row_id)::integer as civil_case_count
    from public.site_federal_branch as branch
    left join public.agency_personnel as ap on branch.agency_id = ap.agency_id
    left join public.review_personnel as rp on ap.id = rp.agency_personnel_id
    left join public.reached_record as review_reached
        on
            review_reached.table_name = 'public.reviews'
            and rp.review_id = review_reached.row_id
            and review_reached.published
    left join public.civil_case_personnel as ccp
        on ap.id = ccp.agency_personnel_id
    left join public.reached_record as case_reached
        on
            case_reached.table_name = 'public.civil_cases'
            and ccp.civil_case_id = case_reached.row_id
            and case_reached.published
    group by branch.federal_agency_id
)

select
    fa.id as federal_agency_id,
    fa.slug,
    fa.name,
    counts.personnel_count,
    counts.current_personnel_count,
    page.path,
    page.lastmod,
    coalesce(branch_records.branch_count, 0) as branch_count,
    coalesce(branch_records.report_count, 0) as report_count,
    coalesce(branch_records.civil_case_count, 0) as civil_case_count
from public.federal_agency as fa
inner join public.site_federal_agency_count as counts
    on fa.id = counts.federal_agency_id
left join branch_records on fa.id = branch_records.federal_agency_id
left join public.page_path as page
    on
        page.entity_kind = 'FederalAgency'
        and fa.id = page.entity_id
        and page.page_type = 'federal_agency'
with no data;

create unique index site_federal_agency_page_path_idx
on public.site_federal_agency_page (path);
create unique index site_federal_agency_page_id_idx
on public.site_federal_agency_page (federal_agency_id);

-- Civil cases per scope page, applying the civil case scope rules once
-- (website AGENTS.md): agency (the agency's own agency_personnel rows),
-- place, area and state (agency_personnel rows of agencies located within),
-- federal agency (its branches' rows) and personnel (all the person's rows).
-- civil_cases.location_path_id is not used. Agency and personnel scopes list
-- every linked case; place, area, state and federal agency scopes list only
-- cases in reached_record with published true, and place, area and state only
-- through agencies in reached_record with published true
-- (publish-from-selected-agencies, design "The agency rule").
create materialized view public.site_civil_case_scope as
with case_assignment as (
    select
        ccp.civil_case_id,
        ap.personnel_id,
        ap.agency_id,
        a.location_path_id
    from public.civil_case_personnel as ccp
    inner join public.agency_personnel as ap on ccp.agency_personnel_id = ap.id
    inner join public.agency as a on ap.agency_id = a.id
),

reached_case_assignment as (
    select
        case_assignment.civil_case_id,
        case_assignment.agency_id,
        case_assignment.location_path_id,
        agency_reached.published as agency_published
    from case_assignment
    inner join public.reached_record as case_reached
        on
            case_reached.table_name = 'public.civil_cases'
            and case_assignment.civil_case_id = case_reached.row_id
            and case_reached.published
    left join public.reached_record as agency_reached
        on
            agency_reached.table_name = 'public.agency'
            and case_assignment.agency_id = agency_reached.row_id
),

scope as (
    select
        agency_page.path as scope_path,
        'agency' as scope_level,
        case_assignment.civil_case_id
    from case_assignment
    inner join public.site_agency_page as agency_page
        on case_assignment.agency_id = agency_page.agency_id
    union
    select
        location_page.path as scope_path,
        location_page.level as scope_level,
        reached_case_assignment.civil_case_id
    from reached_case_assignment
    inner join public.site_location_ancestor as ancestor
        on reached_case_assignment.location_path_id = ancestor.location_path_id
    inner join public.site_location_page as location_page
        on ancestor.ancestor_location_path_id = location_page.location_path_id
    where reached_case_assignment.agency_published
    union
    select
        branch.federal_agency_path as scope_path,
        'federal_agency' as scope_level,
        reached_case_assignment.civil_case_id
    from reached_case_assignment
    inner join public.site_federal_branch as branch
        on reached_case_assignment.agency_id = branch.agency_id
    union
    select
        personnel_page.path as scope_path,
        'personnel' as scope_level,
        case_assignment.civil_case_id
    from case_assignment
    inner join public.site_personnel_page as personnel_page
        on case_assignment.personnel_id = personnel_page.personnel_id
)

select
    scope.scope_path,
    scope.scope_level,
    case_page.civil_case_id,
    case_page.path as civil_case_path,
    case_page.title,
    case_page.cause_number,
    case_page.court,
    case_page.filed_date,
    case_page.date_terminated
from scope
inner join public.site_civil_case_page as case_page
    on scope.civil_case_id = case_page.civil_case_id
with no data;

create unique index site_civil_case_scope_key_idx
on public.site_civil_case_scope (scope_path, civil_case_id);

-- Licensing authority pages: the licensing_authority rows with a page_path row
-- of either status (publish-from-selected-agencies, design "page_path"), with
-- path, state_path, state_code and lastmod from page_path. path is the state
-- path plus licensing-authority/. Counts: licenses, license actions and
-- license actions labeled "Adverse Action" of the authority, and active
-- annotations attached to it.
create materialized view public.site_licensing_authority_page as
with license_counts as (
    select
        al.licensing_authority_id,
        count(distinct l.id)::integer as license_count,
        count(distinct case
            when action.case_number is null then action.id
            else row(l.personnel_id, action.action, action.action_date, action.end_date, action.case_number,
            action.document_url, action.allegation, action.violation, action.finding,
            action.chief_action, action.sanction)::text
        end)::integer as license_action_count,
        count(distinct case
            when action.case_number is null then action.id
            else row(l.personnel_id, action.action, action.action_date, action.end_date, action.case_number,
            action.document_url, action.allegation, action.violation, action.finding,
            action.chief_action, action.sanction)::text
        end) filter (
            where action.labels @> '[{"text": "Adverse Action"}]'
        )::integer as adverse_action_count
    from public.authority_license as al
    inner join public.license as l on al.id = l.authority_license_id
    left join public.license_action as action on l.id = action.license_id
    group by al.licensing_authority_id
),

annotation_counts as (
    select
        licensing_authority_id,
        count(*)::integer as annotation_count
    from public.data_annotation
    where status = 'active' and licensing_authority_id is not null
    group by licensing_authority_id
)

select
    la.id as licensing_authority_id,
    la.name,
    la.abbreviation,
    la.website,
    page.state_path,
    state_lp.display_name as state_name,
    state_lp.segment as state_segment,
    page.state_code,
    page.path,
    page.lastmod,
    coalesce(license_counts.license_count, 0) as license_count,
    coalesce(license_counts.license_action_count, 0) as license_action_count,
    coalesce(license_counts.adverse_action_count, 0) as adverse_action_count,
    coalesce(annotation_counts.annotation_count, 0) as annotation_count
from public.page_path as page
inner join public.licensing_authority as la on page.entity_id = la.id
inner join public.location_path as state_lp
    on la.location_path_id = state_lp.location_path_id
left join license_counts on la.id = license_counts.licensing_authority_id
left join annotation_counts on la.id = annotation_counts.licensing_authority_id
where page.page_type = 'licensing_authority'
with no data;

create unique index site_licensing_authority_page_path_idx
on public.site_licensing_authority_page (path);
create unique index site_licensing_authority_page_id_idx
on public.site_licensing_authority_page (licensing_authority_id);
create index site_licensing_authority_page_state_path_idx
on public.site_licensing_authority_page (state_path);

-- License counts per (authority, license type, status) and license action
-- counts per (authority, action), with the latest action date. Actions group
-- by the source action text until license_action_type exists (tasks.md 3,
-- 9.10). A license action with a case number counts once per person, however
-- many of the person's licenses carry a copy of it.
create materialized view public.site_licensing_authority_count as
select
    authority_page.path as authority_path,
    'license' as row_kind,
    al.name as type_name,
    l.status,
    count(*)::integer as record_count,
    null::date as latest_date
from public.license as l
inner join public.authority_license as al on l.authority_license_id = al.id
inner join public.site_licensing_authority_page as authority_page
    on al.licensing_authority_id = authority_page.licensing_authority_id
group by authority_page.path, al.name, l.status
union all
select
    authority_page.path as authority_path,
    'license_action' as row_kind,
    action.action as type_name,
    null::text as status,
    count(distinct case
        when action.case_number is null then action.id
        else row(l.personnel_id, action.action, action.action_date, action.end_date, action.case_number,
        action.document_url, action.allegation, action.violation, action.finding,
        action.chief_action, action.sanction)::text
    end)::integer as record_count,
    max(action.action_date) as latest_date
from public.license_action as action
inner join public.license as l on action.license_id = l.id
inner join public.authority_license as al on l.authority_license_id = al.id
inner join public.site_licensing_authority_page as authority_page
    on al.licensing_authority_id = authority_page.licensing_authority_id
group by authority_page.path, action.action
with no data;

create unique index site_licensing_authority_count_key_idx
on public.site_licensing_authority_count (
    authority_path, row_kind, type_name, status
) nulls not distinct;

-- Topic pages: the published topic rows of page_path (design.md D7;
-- publish-from-selected-agencies, design "page_path"), with path,
-- state_path, state_code and lastmod from page_path. scope_path is the path
-- of the page the topic belongs to. record_count is that page's count for the
-- topic: agency personnel_count, report_count or civil_case_count; state, area
-- and place report_count or civil_case_count (site_location_count); personnel
-- report_count or civil_case_count; federal agency personnel_count,
-- report_count or civil_case_count (site_federal_agency_page). An agency's
-- civil-cases page also exists when it has only cases from staff members'
-- other jobs; its record_count is the agency's own civil_case_count, which
-- never includes them.
create materialized view public.site_topic_page as
select
    scope.path as scope_path,
    topic.topic,
    topic_page.state_path,
    topic_page.state_code,
    topic_page.lastmod,
    topic_page.path,
    case topic_page.entity_kind
        when 'Agency' then 'agency'
        when 'Personnel' then 'personnel'
        when 'FederalAgency' then 'federal_agency'
        else location_page.level
    end as scope_kind,
    case topic_page.entity_kind
        when 'Agency'
            then
                case topic.topic
                    when 'personnel' then agency_page.personnel_count
                    when 'reports' then agency_page.report_count
                    else agency_page.civil_case_count
                end
        when 'Personnel'
            then
                case topic.topic
                    when 'reports' then personnel_page.report_count
                    else personnel_page.civil_case_count
                end
        when 'FederalAgency'
            then
                case topic.topic
                    when 'personnel' then federal_page.personnel_count
                    when 'reports' then federal_page.report_count
                    else federal_page.civil_case_count
                end
        else
            case topic.topic
                when 'reports' then location_page.report_count
                else location_page.civil_case_count
            end
    end as record_count
from public.page_path as topic_page
inner join public.page_path as scope
    on
        topic_page.entity_kind = scope.entity_kind
        and topic_page.entity_id = scope.entity_id
        and scope.page_type in (
            'agency', 'location', 'personnel', 'federal_agency'
        )
inner join (
    values ('personnel'), ('reports'), ('civil-cases')
) as topic (topic)
    on topic_page.path = scope.path || topic.topic || '/'
left join public.site_agency_page as agency_page
    on
        topic_page.entity_kind = 'Agency'
        and topic_page.entity_id = agency_page.agency_id
left join public.site_personnel_page as personnel_page
    on
        topic_page.entity_kind = 'Personnel'
        and topic_page.entity_id = personnel_page.personnel_id
left join public.site_location_page as location_page
    on
        topic_page.entity_kind = 'LocationPath'
        and topic_page.entity_id = location_page.location_path_id
left join public.site_federal_agency_page as federal_page
    on
        topic_page.entity_kind = 'FederalAgency'
        and topic_page.entity_id = federal_page.federal_agency_id
where topic_page.page_type = 'topic' and topic_page.status = 'published'
with no data;

create unique index site_topic_page_path_idx on public.site_topic_page (path);
create index site_topic_page_scope_path_idx
on public.site_topic_page (scope_path);

-- Every active annotation with the record it is attached to (entity_kind and
-- entity_id: the record kind and id of its attachment column, as page_path
-- names them; publish-from-selected-agencies, design "Annotations"), its type
-- label, its message and its links. The annotation shows wherever that record
-- is shown; it has a data-annotations route and a link only when that record's
-- own page has a published page_path row. A stored link whose url (before any
-- #fragment) is not the path of a published page_path row is returned with a
-- null url, so the label shows without a link. The site renders these columns
-- and decides nothing.
create materialized view public.site_annotation as
select
    annotation.id as data_annotation_id,
    authority_page.path as licensing_authority_path,
    annotation.type,
    annotation_type.label as type_label,
    annotation.message,
    annotation.display_value,
    annotation.display_replacement_value,
    annotation.source_namespace,
    annotation.source_record_id,
    case
        when annotation.personnel_id is not null then 'Personnel'
        when annotation.agency_id is not null then 'Agency'
        when annotation.review_id is not null then 'Review'
        when annotation.civil_case_id is not null then 'CivilCase'
        when annotation.location_path_id is not null then 'LocationPath'
        when annotation.federal_agency_id is not null then 'FederalAgency'
        when
            annotation.licensing_authority_id is not null
            then 'LicensingAuthority'
    end as entity_kind,
    coalesce(
        annotation.personnel_id,
        annotation.agency_id,
        annotation.review_id,
        annotation.civil_case_id,
        annotation.location_path_id,
        annotation.federal_agency_id,
        annotation.licensing_authority_id
    ) as entity_id,
    (
        select
            jsonb_agg(
                jsonb_build_object(
                    'url',
                    case
                        when page.path is not null then link.value -> 'url'
                        else 'null'::jsonb
                    end,
                    'label',
                    link.value -> 'label'
                )
                order by link.position
            )
        from
            jsonb_array_elements(annotation.links)
            with ordinality as link (value, position)
        left join public.page_path as page
            on
                split_part(link.value ->> 'url', '#', 1) = page.path
                and page.status = 'published'
    ) as links
from public.data_annotation as annotation
left join public.data_annotation_type as annotation_type
    on annotation.type = annotation_type.type
left join public.site_licensing_authority_page as authority_page
    on annotation.licensing_authority_id = authority_page.licensing_authority_id
where annotation.status = 'active'
with no data;

create unique index site_annotation_id_idx
on public.site_annotation (data_annotation_id);
create index site_annotation_entity_idx
on public.site_annotation (entity_kind, entity_id);
create index site_annotation_licensing_authority_path_idx
on public.site_annotation (licensing_authority_path);
create index site_annotation_source_namespace_idx
on public.site_annotation (source_namespace);
create index site_annotation_type_idx on public.site_annotation (type);

-- The licensing authority page's list of license actions with details: one row
-- per license action with a case number, document or decision detail, taken
-- once per person and published fields. Minnesota writes the same
-- license action on each Minnesota license the person holds; license_types
-- lists those licenses. id is the first license_action id of the group.
create view public.site_licensing_authority_license_action as
select
    al.licensing_authority_id,
    l.personnel_id,
    min(action.id) as id,
    array_agg(distinct al.name order by al.name) as license_types,
    action.action,
    action.action_date,
    action.end_date,
    action.case_number,
    action.document_url,
    action.allegation,
    action.violation,
    action.finding,
    action.chief_action,
    action.sanction
from public.license_action as action
inner join public.license as l on action.license_id = l.id
inner join public.authority_license as al on l.authority_license_id = al.id
where num_nonnulls(
    action.case_number, action.document_url, action.end_date, action.allegation,
    action.violation, action.finding, action.chief_action, action.sanction
) > 0
group by
    al.licensing_authority_id,
    l.personnel_id,
    action.action,
    action.action_date,
    action.end_date,
    action.case_number,
    action.document_url,
    action.allegation,
    action.violation,
    action.finding,
    action.chief_action,
    action.sanction;
