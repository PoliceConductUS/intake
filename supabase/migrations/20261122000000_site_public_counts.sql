-- The employment status rule the site count and page views read
-- (supply-site-display-data). The count views themselves are materialized
-- views in 20261123200000_site_page_views.sql.

-- Employment status of each agency_personnel row at the as-of date of the
-- latest site refresh, by public.employment_status.
create view public.site_agency_personnel_employment as
select
    ap.id as agency_personnel_id,
    ap.agency_id,
    ap.personnel_id,
    public.employment_status(
        ap, (select sr.as_of from public.site_refresh as sr)
    ) as employment_status
from public.agency_personnel as ap;
