## Why

The CourtListener acquire stops at cases filed in 2022, so it misses earlier cases that name officers who still work at an agency. 40 of the 71 hand-matched cases in the retired seed were filed before 2022, and none of them is in the database.

## What Changes

- From: every agency is searched for cases filed since `COURTLISTENER_MIN_YEAR`, 2022 by default.
- To: each agency is searched for cases filed since the earliest `start_date` of its officers whose `public.employment_status` is `Current` on the run date.
- The `COURTLISTENER_MIN_YEAR` setting is removed.
- An agency searched only because of officers who left recently (25 of 3,422) has no active officer and keeps the 2022-01-01 start.

- A case is no longer linked to an officer whose job at the agency started after the case was filed. Searching further back returns many cases that name a different person with the same name.

## Capabilities

### New Capabilities

- `courtlistener-docket-search`: how far back the CourtListener acquire searches for an agency, and which officers a case can be linked to.

## Impact

- Code: `src/cli/acquire/acquire-data-context.ts` supplies `earliestCurrentStart`; `sources/com/courtlistener/www/api/acquire.ts` uses it. `src/cli/transform/personnel-resolver.ts` leaves out later jobs, and `sources/com/courtlistener/www/api/transform.ts` gives it the filing date.
- Data: the next acquire asks every search again, because the filing date is part of the cached request. `verify.md` records how many more dockets it returns.
