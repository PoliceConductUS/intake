## Decisions

1. **Active.** An officer is active when `public.employment_status(agency_personnel, run date)` is `Current`, the rule `public.selected_agency` already uses.
2. **Where the date comes from.** `AcquireDataContext.agencies` returns `earliestCurrentStart` for each agency, from the query that already reads its officers. The acquire never reads the database.
3. **No active officer.** The owner's rule gives no date for an agency with none. It keeps the 2022-01-01 start it had.
4. **Setting removed.** `COURTLISTENER_MIN_YEAR` is gone; the rule leaves nothing for it to set.

## Risks / Trade-offs

- 478 agencies have active officers who all joined after 2022. Their search starts later than before, so a case filed between 2022 and that date that names only former officers is no longer returned. Four cases now in the database are in that group.
- When an agency's longest-serving officer leaves, its date moves forward and its searches are asked again.
- A source's placeholder start date widens one agency's search: Oregon State Police has an active officer with a start date of 1901-01-01.
