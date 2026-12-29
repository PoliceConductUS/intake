-- Arrest records as rows (import-arrest-records, design D1; ADR 0051). A
-- source stores every field of a public release as the release shows it, so
-- the text columns that hold source values have no not-blank check.

-- Official patrol beat polygons of an agency.
create table public.police_beat (
    id text primary key,
    agency_id text not null references public.agency (id) on delete cascade,
    code text not null check (char_length(btrim(code)) > 0),
    name text not null check (char_length(btrim(name)) > 0),
    geometry jsonb not null constraint police_beat_geometry_check check (
        (
            geometry ->> 'type' = 'Polygon'
            or geometry ->> 'type' = 'MultiPolygon'
        )
        and jsonb_typeof(geometry -> 'coordinates') = 'array'
    ),
    data_source_values jsonb not null default '{}'::jsonb check (
        jsonb_typeof(data_source_values) = 'object'
    ),
    unique (agency_id, code)
);

-- One row per booking.
create table public.arrest (
    id text primary key,
    agency_id text not null references public.agency (id) on delete cascade,
    booking_number text not null check (char_length(btrim(booking_number)) > 0),
    arrestee_name text,
    arrestee_home_address text,
    arrestee_home_zip text,
    arrestee_home_latitude double precision,
    arrestee_home_longitude double precision,
    residential_tract_geoid text check (residential_tract_geoid ~ '^\d{11}$'),
    arrestee_race text,
    arrestee_sex text,
    arrestee_age text,
    arrest_date date not null,
    arrest_time time,
    arrest_location text,
    arrest_latitude double precision,
    arrest_longitude double precision,
    arrest_geocode_method text,
    arrest_geocode_quality text,
    source_district text,
    police_beat_id text references public.police_beat (id),
    beat_status text not null check (char_length(btrim(beat_status)) > 0),
    income_status text not null check (char_length(btrim(income_status)) > 0),
    source_row_count integer not null check (source_row_count > 0),
    report_no text,
    arr_officer_badge text,
    arrest_officer_name text,
    booking_date date,
    booking_time time,
    assisting_officers text,
    transporting_officers text,
    booking_officer text,
    data_source_values jsonb not null default '{}'::jsonb check (
        jsonb_typeof(data_source_values) = 'object'
    ),
    unique (agency_id, booking_number)
);

create index arrest_police_beat_id_idx on public.arrest (police_beat_id);

-- One row per resolved arresting officer of a booking.
create table public.arrest_agency_personnel (
    id text primary key,
    arrest_id text not null references public.arrest (id) on delete cascade,
    agency_personnel_id text not null references public.agency_personnel (
        id
    ) on delete cascade,
    source_officer_name text not null check (
        char_length(btrim(source_officer_name)) > 0
    ),
    data_source_values jsonb not null default '{}'::jsonb check (
        jsonb_typeof(data_source_values) = 'object'
    ),
    unique (arrest_id, agency_personnel_id)
);

create index arrest_agency_personnel_agency_personnel_id_idx
on public.arrest_agency_personnel (agency_personnel_id);

-- One row per source charge row. source_ordinal is the row's position among
-- the booking's charge rows in source order; exact repeats stay separate rows.
create table public.arrest_charge (
    id text primary key,
    arrest_id text not null references public.arrest (id) on delete cascade,
    charge_code text not null,
    charge_literal text not null,
    charge_level text not null,
    source_ordinal integer not null check (source_ordinal > 0),
    data_source_values jsonb not null default '{}'::jsonb check (
        jsonb_typeof(data_source_values) = 'object'
    ),
    unique (arrest_id, source_ordinal)
);

-- One row per source offense row.
create table public.arrest_offense (
    id text primary key,
    arrest_id text not null references public.arrest (id) on delete cascade,
    offense_code text not null,
    description text not null,
    source_offenses text not null,
    source_ordinal integer not null check (source_ordinal > 0),
    data_source_values jsonb not null default '{}'::jsonb check (
        jsonb_typeof(data_source_values) = 'object'
    ),
    unique (arrest_id, source_ordinal)
);

-- ACS median household income of a census tract.
create table public.census_tract_household_income (
    id text primary key,
    tract_geoid text not null check (tract_geoid ~ '^\d{11}$'),
    estimate integer,
    margin_of_error integer,
    estimate_annotation text,
    margin_of_error_annotation text,
    topcoded boolean not null,
    vintage text not null check (char_length(btrim(vintage)) > 0),
    data_source_values jsonb not null default '{}'::jsonb check (
        jsonb_typeof(data_source_values) = 'object'
    ),
    unique (tract_geoid)
);

-- Income bands (manual records). A tract is in a band when its estimate is at
-- or above lower_limit and below upper_limit; a null upper_limit means no
-- upper limit.
create table public.household_income_band (
    id text primary key,
    label text not null check (char_length(btrim(label)) > 0),
    lower_limit integer not null check (lower_limit >= 0),
    upper_limit integer,
    data_source_values jsonb not null default '{}'::jsonb check (
        jsonb_typeof(data_source_values) = 'object'
    ),
    unique (label),
    constraint household_income_band_check check (upper_limit > lower_limit)
);

-- Graph roles (publish-from-selected-agencies, design "Table roles"). The two
-- tables with no foreign key cannot have a distance from a root, so they are
-- operational.
insert into meta.catalog (schema_name, table_name, properties)
values
    ('public', 'police_beat', '{"graph": "record"}'),
    ('public', 'arrest', '{"graph": "record"}'),
    ('public', 'arrest_agency_personnel', '{"graph": "record"}'),
    ('public', 'arrest_charge', '{"graph": "record"}'),
    ('public', 'arrest_offense', '{"graph": "record"}'),
    ('public', 'census_tract_household_income', '{"graph": "operational"}'),
    ('public', 'household_income_band', '{"graph": "operational"}');
