-- Labels a source sets on its license actions and assignments, and the
-- explanations a source writes about the licensing authority it describes
-- (source-set-labels).

-- A non-empty array of {citation, url}: citation names the law or rule, url
-- is its official https:// page.
create function public.citations_valid(value jsonb)
returns boolean
language sql
immutable
as $$
    select
        jsonb_typeof(value) = 'array'
        and jsonb_array_length(value) > 0
        and not exists (
            select 1
            from jsonb_array_elements(value) as citation
            where
                jsonb_typeof(citation) <> 'object'
                or jsonb_typeof(citation -> 'citation') is distinct from 'string'
                or char_length(btrim(citation ->> 'citation')) = 0
                or jsonb_typeof(citation -> 'url') is distinct from 'string'
                or (citation ->> 'url') not like 'https://_%'
                or exists (
                    select 1
                    from jsonb_object_keys(citation) as key
                    where key not in ('citation', 'url')
                )
        );
$$;

-- An explanation of something counterintuitive about one licensing authority,
-- written by the source that writes the authority record. body is markdown.
create table public.licensing_authority_explanation (
    id text primary key check (char_length(btrim(id)) > 0),
    licensing_authority_id text not null
    references public.licensing_authority (id) on delete restrict,
    heading text not null check (char_length(btrim(heading)) > 0),
    body text not null check (char_length(btrim(body)) > 0),
    citations jsonb not null,
    sort_order integer not null,
    created_at timestamp with time zone not null
    default timezone('utc'::text, now()),
    updated_at timestamp with time zone not null
    default timezone('utc'::text, now()),
    data_source_values jsonb not null default '{}'::jsonb
    check (jsonb_typeof(data_source_values) = 'object'),
    constraint licensing_authority_explanation_citations_valid
    check (public.citations_valid(citations))
);

create index licensing_authority_explanation_authority_idx
on public.licensing_authority_explanation (licensing_authority_id, sort_order);

insert into meta.catalog (schema_name, table_name, properties)
values ('public', 'licensing_authority_explanation', '{"graph": "operational"}');

-- A label is {text, tone} with an optional explanation_id: text is shown to
-- readers, tone is warning (the only tone), explanation_id names the
-- licensing_authority_explanation the label links to.
create function public.labels_valid(value jsonb)
returns boolean
language sql
immutable
as $$
    select
        jsonb_typeof(value) = 'array'
        and not exists (
            select 1
            from jsonb_array_elements(value) as label
            where
                jsonb_typeof(label) <> 'object'
                or jsonb_typeof(label -> 'text') is distinct from 'string'
                or char_length(btrim(label ->> 'text')) = 0
                or (label ->> 'tone') is distinct from 'warning'
                or (
                    label ? 'explanation_id'
                    and (
                        jsonb_typeof(label -> 'explanation_id') <> 'string'
                        or char_length(btrim(label ->> 'explanation_id')) = 0
                    )
                )
                or exists (
                    select 1
                    from jsonb_object_keys(label) as key
                    where key not in ('text', 'tone', 'explanation_id')
                )
        );
$$;

alter table public.license_action
add column labels jsonb not null default '[]'::jsonb
constraint license_action_labels_valid check (public.labels_valid(labels));

-- The default fills existing rows only; every new row states its labels.
alter table public.license_action alter column labels drop default;

alter table public.agency_personnel
add column labels jsonb not null default '[]'::jsonb
constraint agency_personnel_labels_valid check (public.labels_valid(labels));

-- The default fills existing rows only; every new row states its labels.
alter table public.agency_personnel alter column labels drop default;
