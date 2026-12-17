-- Employment status of each agency_personnel row
-- (publish-from-selected-agencies).

-- What a source states directly about whether the person works at the
-- agency. Null means the source does not say.
alter table public.agency_personnel
add column reported_employment text
constraint agency_personnel_reported_employment_check
check (reported_employment in ('employed', 'not_employed'));

-- The time and as-of date of the latest site refresh. At most one row.
create table public.site_refresh (
    refreshed_at timestamptz primary key,
    as_of date not null
);

create unique index site_refresh_one_row on public.site_refresh ((true));

-- The end of an agency_personnel row as text: the stored end_date, or, when it
-- is null, the data_source_values effective value. Null when both are null.
create function public.employment_end_value(ap public.agency_personnel)
returns text
language sql
stable
as $$
    select
        coalesce(
            to_char(ap.end_date, 'YYYY-MM-DD'),
            ap.data_source_values -> 'end_date' ->> 'effective_value'
        )
$$;

-- The end as a date. Null when there is no end or the value is not a real
-- YYYY-MM-DD calendar date.
create function public.employment_end(ap public.agency_personnel)
returns date
language sql
stable
as $$
    select
        case
            when
                public.employment_end_value(ap) ~ '^\d{4}-\d{2}-\d{2}$'
                and pg_input_is_valid(public.employment_end_value(ap), 'date')
                then public.employment_end_value(ap)::date
        end
$$;

-- The only definition of employment status. Start and end resolve like
-- employment_end. With a start that is absent or on or before as_of, and an
-- end (when both exist) on or after the start:
-- Former: an end before as_of, or no end and reported_employment
-- not_employed.
-- Current: an end on or after as_of, or no end and reported_employment
-- employed or null.
-- Unknown: every other row (an invalid start or end, a start after as_of, or
-- an end before the start).
-- plpgsql so that the start and end resolve once per call; the site views
-- call it for every agency_personnel row on each site refresh.
create function public.employment_status(
    ap public.agency_personnel, as_of date
)
returns text
language plpgsql
stable
as $$
declare
    start_value text := coalesce(
        to_char(ap.start_date, 'YYYY-MM-DD'),
        ap.data_source_values -> 'start_date' ->> 'effective_value'
    );
    end_value text := public.employment_end_value(ap);
    end_on date := public.employment_end(ap);
    start_on date;
begin
    if
        start_value ~ '^\d{4}-\d{2}-\d{2}$'
        and pg_input_is_valid(start_value, 'date')
    then
        start_on := start_value::date;
    end if;
    return case
        when start_value is not null and start_on is null then 'Unknown'
        when end_value is not null and end_on is null then 'Unknown'
        when start_on > as_of then 'Unknown'
        when end_on < start_on then 'Unknown'
        when end_on < as_of then 'Former'
        when end_on is not null then 'Current'
        when ap.reported_employment = 'not_employed' then 'Former'
        else 'Current'
    end;
end;
$$;
