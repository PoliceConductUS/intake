-- The arrest aggregate tables are dropped (import-arrest-records, task 4.2;
-- design D4, "Views replace the aggregate tables"). The website reads
-- site_arrest_coverage and site_arrest_breakdown, which count the arrest
-- record rows; neither view reads arrest_profile or agency_arrest_profile, so
-- this changes no view and refresh_site_projections(as_of) is unchanged.

delete from meta.approved_edge
where
    from_table in ('public.arrest_profile', 'public.agency_arrest_profile')
    or to_table in ('public.arrest_profile', 'public.agency_arrest_profile');

delete from meta.catalog
where table_name in ('arrest_profile', 'agency_arrest_profile');

drop table public.arrest_profile;
drop table public.agency_arrest_profile;
