-- The site's licensing authority page lists license actions that carry a case
-- number, document or decision detail. Without statistics on that expression,
-- the planner guesses about 33,000 matching rows when about 540 exist, and
-- builds a parallel hash over every license of the authority. That hash uses
-- the database's shared memory, which runs out when several pages render at
-- once.
create statistics public.license_action_detail_count
  on (num_nonnulls(case_number, document_url, end_date, allegation, violation,
    finding, chief_action, sanction))
  from public.license_action;

analyze public.license_action;
