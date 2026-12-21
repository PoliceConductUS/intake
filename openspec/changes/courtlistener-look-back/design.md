# Design

## Decisions

1. **Active.** An officer is active when `public.employment_status(agency_personnel, run date)` is `Current`, the rule `public.selected_agency` already uses. (Replaced by `courtlistener-agency-search`: the date is the earliest start of any of the agency's officers, current or former, from `earliestStart`.)
2. **Where the date comes from.** `AcquireDataContext.agencies` returns `earliestCurrentStart` for each agency, from the query that already reads its officers. The acquire never reads the database. (Replaced by `courtlistener-agency-search`: the date is the earliest start of any of the agency's officers, current or former, from `earliestStart`. `earliestCurrentStart` stays in the record; CourtListener no longer reads it.)
3. **No active officer.** The owner's rule gives no date for an agency with none. It keeps the 2022-01-01 start it had. (Replaced by `courtlistener-agency-search` in part: the 2022-01-01 start still holds, but it applies only when no officer, current or former, has a start date.)
4. **Setting removed.** `COURTLISTENER_MIN_YEAR` is gone; the rule leaves nothing for it to set.
5. **One search per name.** Agencies of one city or county search the same party name. It is searched once, from the earliest of their dates, and each agency keeps only the dockets filed since its own date. With a search per agency, half the requests were repeats. (Replaced by `courtlistener-agency-search` decision 2: no party name is searched; agencies with the same names and the same courts share one search of complaint text, from the earliest of their dates, and each agency keeps only the cases since its own date.)
6. **Pace.** Requests are spaced to 70 a minute, under the account's limits of 75 a minute and 5,000 an hour, and a refused page is asked for again without starting its search over.
7. **Start date.** Moved to `officer-matching` in `shared-officer-matching`, which has the rule for every source.

## Risks / Trade-offs

- A case about a former officer can still be linked to a current officer of the same name who started before it was filed, when the former officer's job is not recorded. Minnesota gives no agency for most former officers. (Replaced by `courtlistener-agency-search`, which dates the search from current and former officers.)
- 478 agencies have active officers who all joined after 2022. Their search starts later than before, so a case filed between 2022 and that date that names only former officers is no longer returned. Four cases now in the database are in that group. (Replaced by `courtlistener-agency-search`, which dates the search from current and former officers.)
- When an agency's longest-serving officer leaves, its date moves forward and its searches are asked again. (Replaced by `courtlistener-agency-search`, which dates the search from current and former officers.)
- A source's placeholder start date widens one agency's search: Oregon State Police has an active officer with a start date of 1901-01-01.
