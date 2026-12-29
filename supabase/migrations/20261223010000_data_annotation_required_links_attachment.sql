-- supply-site-display-data task 9.11a. Every data_annotation row holds its
-- links and exactly one attachment column. Both rules held for every row when
-- this was written (2,549 rows), so no row changes.
-- assert_site_projections() raised on an active row that broke them until
-- now; the table now refuses the write.

alter table public.data_annotation
alter column links set not null,
drop constraint data_annotation_one_attachment,
add constraint data_annotation_one_attachment check (
    num_nonnulls(
        personnel_id,
        agency_id,
        review_id,
        civil_case_id,
        location_path_id,
        federal_agency_id,
        licensing_authority_id
    ) = 1
);
