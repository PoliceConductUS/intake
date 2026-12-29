-- One row per `Arrest Data` row of a booking (import-arrest-records, design
-- D1; owner, 2026-12-26: "Keep them with each incident"). One booking can be
-- on several source rows, each a different incident with its own home address
-- and arrest location. The row holds the incident number, the home address
-- and the arrest location of its source row together, with what intake places
-- from that address and that location. source_ordinal is the row's position
-- among the booking's source rows. A row with no incident number, no home
-- address or no arrest location is still a row.
create table public.arrest_incident (
    id text primary key,
    arrest_id text not null references public.arrest (id) on delete cascade,
    source_ordinal integer not null check (source_ordinal > 0),
    incident_number text,
    arrestee_home_address text,
    arrestee_home_latitude double precision,
    arrestee_home_longitude double precision,
    residential_tract_geoid text check (residential_tract_geoid ~ '^\d{11}$'),
    arrest_location text,
    arrest_latitude double precision,
    arrest_longitude double precision,
    arrest_geocode_method text,
    arrest_geocode_quality text,
    police_beat_id text references public.police_beat (id),
    beat_status text not null check (char_length(btrim(beat_status)) > 0),
    income_status text not null check (char_length(btrim(income_status)) > 0),
    data_source_values jsonb not null default '{}'::jsonb check (
        jsonb_typeof(data_source_values) = 'object'
    ),
    unique (arrest_id, source_ordinal)
);

create index arrest_incident_police_beat_id_idx
on public.arrest_incident (police_beat_id);

insert into meta.catalog (schema_name, table_name, properties)
values ('public', 'arrest_incident', '{"graph": "record"}');

-- arrest_incident now holds these, for each source row. An arrest keeps no
-- copy. The arrest tables are empty: no import has run.
alter table public.arrest
drop column incident_numbers,
drop column arrestee_home_address,
drop column arrestee_home_latitude,
drop column arrestee_home_longitude,
drop column residential_tract_geoid,
drop column arrest_location,
drop column arrest_latitude,
drop column arrest_longitude,
drop column arrest_geocode_method,
drop column arrest_geocode_quality,
drop column police_beat_id,
drop column beat_status,
drop column income_status;
