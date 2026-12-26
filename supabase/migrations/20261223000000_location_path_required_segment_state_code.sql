-- supply-site-display-data task 9.2a. Every location_path row holds its own
-- URL segment, and state_code is set on state rows and only there. Both rules
-- held for every row when this was written (60,399 rows), so no row changes.
-- assert_site_projections() raised on them until now; the table now refuses
-- the write.

alter table public.location_path
alter column segment set not null,
add constraint location_path_state_code_on_state_rows check (
    (level = 'state') = (state_code is not null)
);
