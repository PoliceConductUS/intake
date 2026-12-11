-- A docket number is unique only within its court (ADR 0028): the Northern
-- District of Texas and the District of Oregon both have a 3:22-cv-01193.
drop index public.civil_cases_cause_number_key;

create unique index civil_cases_court_cause_number_key
on public.civil_cases (court, cause_number) nulls not distinct;
