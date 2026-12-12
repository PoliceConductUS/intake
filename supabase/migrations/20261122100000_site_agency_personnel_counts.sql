-- Indexes for per-agency and per-person agency_personnel lookups. The
-- per-agency staff counts are site_agency_count in
-- 20261123200000_site_page_views.sql.

create index if not exists agency_personnel_agency_id_idx
on public.agency_personnel (agency_id);

create index if not exists agency_personnel_personnel_id_idx
on public.agency_personnel (personnel_id);
