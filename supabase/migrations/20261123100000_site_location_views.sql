-- Plain rule views the site page views read (supply-site-display-data,
-- "Page-shaped views", layer 1). Each holds one rule; the materialized page
-- views in 20261123200000_site_page_views.sql read them.

-- Each location_path row paired with itself and each of its ancestors,
-- following parent_location_path_id. depth is 0 for the row itself. The
-- chain is followed per location_path row (lateral), so a query that joins
-- on location_path_id reads only the chains of the rows it joins.
create view public.site_location_ancestor as
select
    lp.location_path_id,
    ancestor.ancestor_location_path_id,
    ancestor.ancestor_level,
    ancestor.depth
from
    public.location_path as lp,
    lateral (
        with recursive chain as (
            select
                lp.location_path_id as ancestor_location_path_id,
                lp.level as ancestor_level,
                lp.parent_location_path_id as next_location_path_id,
                0 as depth
            union all
            select
                parent.location_path_id as ancestor_location_path_id,
                parent.level as ancestor_level,
                parent.parent_location_path_id as next_location_path_id,
                chain.depth + 1 as depth
            from chain
            inner join public.location_path as parent
                on chain.next_location_path_id = parent.location_path_id
        )

        select
            chain.ancestor_location_path_id,
            chain.ancestor_level,
            chain.depth
        from chain
    ) as ancestor;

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
