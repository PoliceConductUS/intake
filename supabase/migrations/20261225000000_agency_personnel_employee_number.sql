-- An agency's internal employee number for an assignment
-- (import-arrest-records, design D2). Only a roster the agency supplies fills
-- it; intake never infers one. A number is used once at an agency.
alter table public.agency_personnel
add column employee_number text,
add constraint agency_personnel_employee_number_not_blank
check (employee_number is null or char_length(btrim(employee_number)) > 0);

-- A unique index, not a unique constraint: the import reads a table's unique
-- constraint as the key that names a record (BUSINESS_KEYS), and an
-- assignment is not named by its employee number.
create unique index agency_personnel_agency_id_employee_number_key
on public.agency_personnel (agency_id, employee_number);
