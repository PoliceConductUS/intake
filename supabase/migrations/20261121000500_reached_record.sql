-- The rows the latest site refresh reached (publish-from-selected-agencies,
-- design "The walk"). public.refresh_site_projections(as_of) truncates and
-- fills it: first from every federal_agency row and every
-- selected_agency(as_of) row with published true, then from every
-- aged_out_agency(as_of) row with published false, inserting only rows not
-- already present. "Reached" means in reached_record with published true.
--
-- table_name is schema-qualified (public.agency), as in meta.approved_edge;
-- row_id is the row's one-column primary key as text.
create table public.reached_record (
    table_name text not null,
    row_id text not null,
    published boolean not null,
    primary key (table_name, row_id)
);

-- Its graph role (design "Table roles").
insert into meta.catalog (schema_name, table_name, properties)
values ('public', 'reached_record', '{"graph": "operational"}');
