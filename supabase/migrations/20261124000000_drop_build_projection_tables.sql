-- The site reads site_* views, not build projections
-- (publish-from-selected-agencies). Nothing reads these tables.
drop table public.build_page_payload, public.agency_zip_index,
public.location_path_closure;
