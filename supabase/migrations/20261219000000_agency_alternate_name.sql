-- Other names an agency goes by. agency.name is the source's name with its
-- abbreviations spelled out; the source's original spelling is kept here when
-- it differs. Intake never deletes one.
create table public.agency_alternate_name (
    id text primary key,
    agency_id text not null references public.agency (
        id
    ) on delete cascade,
    name text not null check (char_length(btrim(name)) > 0),
    data_source_values jsonb not null default '{}'::jsonb,
    unique (agency_id, name)
);

-- Operational: intake uses alternate names to match agencies, and no site page
-- shows them.
insert into meta.catalog (schema_name, table_name, properties)
values ('public', 'agency_alternate_name', '{"graph": "operational"}');
