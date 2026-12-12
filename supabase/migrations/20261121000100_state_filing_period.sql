-- The Section 1983 filing period of each state, in years, with the statute that
-- sets it (publish-from-selected-agencies). location_path_id is the state's
-- location_path row.
create table public.state_filing_period (
    location_path_id text primary key
    references public.location_path (location_path_id),
    years integer not null check (years > 0),
    citation text not null
);
