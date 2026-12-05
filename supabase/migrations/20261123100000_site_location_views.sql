-- Plain rule views the site page views read (supply-site-display-data,
-- "Page-shaped views", layer 1). Each holds one rule; the materialized page
-- views in 20261123200000_site_page_views.sql read them.

-- Each location_path row paired with itself and each of its ancestors,
-- following parent_location_path_id. depth is 0 for the row itself.
create view public.site_location_ancestor as
with recursive ancestor as (
    select
        lp.location_path_id,
        lp.location_path_id as ancestor_location_path_id,
        lp.level as ancestor_level,
        lp.parent_location_path_id as next_location_path_id,
        0 as depth
    from public.location_path as lp
    union all
    select
        ancestor.location_path_id,
        parent.location_path_id as ancestor_location_path_id,
        parent.level as ancestor_level,
        parent.parent_location_path_id as next_location_path_id,
        ancestor.depth + 1 as depth
    from ancestor
    inner join public.location_path as parent
        on ancestor.next_location_path_id = parent.location_path_id
)

select
    location_path_id,
    ancestor_location_path_id,
    ancestor_level,
    depth
from ancestor;

-- The state of each location_path row: the state row reached through
-- parent_location_path_id, with its stored path, state_code, display_name and
-- segment. A row with no state ancestor has no row here.
create view public.site_location_state as
select
    ancestor.location_path_id,
    state_lp.location_path_id as state_location_path_id,
    state_lp.path as state_path,
    state_lp.state_code,
    state_lp.display_name as state_name,
    state_lp.segment as state_segment
from public.site_location_ancestor as ancestor
inner join public.location_path as state_lp
    on ancestor.ancestor_location_path_id = state_lp.location_path_id
where ancestor.ancestor_level = 'state';

-- The agency page rule (design.md D7): an agency with at least one Current
-- agency_personnel row (site_agency_personnel_employment) whose place has an
-- administrative_area parent under a state parent. One row per agency with
-- a page, naming its place, area and state rows.
create view public.site_agency_page_selection as
select
    a.id as agency_id,
    place_lp.location_path_id as place_location_path_id,
    area_lp.location_path_id as area_location_path_id,
    state_lp.location_path_id as state_location_path_id
from public.agency as a
inner join public.location_path as place_lp
    on a.location_path_id = place_lp.location_path_id
inner join public.location_path as area_lp
    on
        place_lp.parent_location_path_id = area_lp.location_path_id
        and area_lp.level = 'administrative_area'
inner join public.location_path as state_lp
    on
        area_lp.parent_location_path_id = state_lp.location_path_id
        and state_lp.level = 'state'
where exists (
    select 1
    from public.site_agency_personnel_employment as employment
    where
        employment.agency_id = a.id
        and employment.employment_status = 'Current'
);
