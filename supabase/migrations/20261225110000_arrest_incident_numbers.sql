-- Every incident number of a booking (import-arrest-records, design D1;
-- owner, 2026-12-25: "keep every incident number"). One booking can be on
-- several source rows with different incident numbers. The list holds each
-- incident number once, in the order the source gives them. A booking with no
-- incident number has an empty list.
alter table public.arrest
add column incident_numbers text[] not null default '{}'
constraint arrest_incident_numbers_check check (
    array_position(incident_numbers, null) is null
);
