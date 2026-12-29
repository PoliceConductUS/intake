## Why

Irving's arrest file names up to four officers on every row: the arresting officer (a badge number and a name), an assisting officer, a transporting officer and a booking officer. Intake links only the arresting officer, and only by name. Two names can then land on one officer: "ARTURO TORRES" (badge 1257) and "ARTURO L TORRES" (badge 1268) are both linked to Arturo L Torres, and the officer named Arturo Torres has no arrests. The owner called this "bad" on 2026-12-24 and asked for "some way to detect when this happens".

Owner decisions:

- 2026-12-26: "use the badge list to link officers". "I think that needs to come out of irvingtx source in some way - the file needs to be part of an acquire,etc - everything follows the same workflow". "the first version can and should be derrived from the existing doc".
- 2026-12-26: "show the badge on the officer in the database". "there is already a way to cache a property for a record".
- 2026-12-26: "it should include linking N officers with various roles like arresting, assisting, et al".
- 2026-12-26, on a badge with more than one name: "A badge has one holder at a time. A name that appears on a badge only inside another name's period (Wagner's 1 row on badge 1266) does not set the badge." The owner: "Yes, that rule".
- 2026-12-26, on cases the file cannot settle: "how the fuck would I know which one is correct? ... I will have to send that to Irving - same for sabine - so now I need one more bit of output from this task - a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them".
- 2026-12-26, on two officers with one first and last name: "middle initial decides".
- 2026-12-26: "there needs to a an id linking them together in the future".
- 2026-12-27, the mechanism: "I think of it as two things - the badge number on the agency_personnel record - and the way the Irving PD source links an arrest record to an agency_personnel id - I told you the heirarchical algorithm for matching but I can simplify it even further - match by TCOLE ID only - so the arrest data needs a new optional column to contain TCOLE ID - you fill in the correct TCOLE ID for eash record with a definitive match between the arrest and the officer".
- 2026-12-27: "I suspect there are matches that can be made by name alone or some other unambigious value of another field - then cache that match and update the spreadsheet also".
- 2026-12-27: "correcting matches retroactivley is out of scope for 2026".

The order of 2026-12-26 ("badge number, TCOLE ID, employee id, and then name") is superseded by the two answers of 2026-12-27.

## What Changes

Two separate things.

**Thing 1: the badge number on the `agency_personnel` record.**

- `agency_personnel.badge_number` is a column value that is shown with the officer. Nothing reads it to link an arrest.
- The Irving source sets it for a badge of the plain case: the badge has one holder, the holder's name is the name of exactly one Irving officer, and that officer is seen with one badge. 323 officers with today's file.
- The Irving source fills only an empty `badge_number`. It never changes one that is there.
- The owner sets or corrects any other badge number with the existing command `cache set gov/texas/tcole AgencyPersonnel '<source ID of the officer's TCOLE Services row>' badge_number <value> --message "..."`. No cache command changes.

**Thing 2: how the Irving source links an arrest to an `agency_personnel` row.**

- An arrest is linked to an officer by the TCOLE ID (`PUBLIC_GUID`) on the arrest record, and by nothing else. Each of the four officers of a booking has its own optional TCOLE ID. The source no longer calls the shared name matching.
- **BREAKING:** `arrest_agency_personnel` gains `role` (`arresting`, `assisting`, `transporting`, `booking`). One row is one officer in one role on one arrest. `source_officer_name` becomes nullable, because the booking officer is given by badge only. The tables are empty.
- Intake fills the TCOLE ID of an officer entry when the badge or the name of the entry names one officer of the agency. When the badge names one officer and the name another, the entry is the named officer's (owner, 2026-12-27: "Link to the named officer"). The match is saved in the workspace, so it is made once and does not move, and `data reset` keeps it.
- The TCOLE IDs are in a file of the source, `arrest-officer-tcole-ids.csv`, with one row for each booking and role. The transform writes it. A person can place a copy beside the workbook, with TCOLE IDs filled on entries that have none, and acquire reads it with the workbook. Irving's workbook is not edited.
- Correcting a link that is already loaded is out of scope (owner, 2026-12-27). This change has no way to move or remove a loaded link. Changing the TCOLE ID of an already-linked booking and role in the file adds a second link and leaves the first; the run does not stop, and the report lists every such booking and role.
- Annotations, one for each agency with a count, for each role: arrests that name an officer who has no TCOLE ID (design decision 8).
- A report in the source's state folder lists every badge, every entry with no TCOLE ID and why, and the cases that wait for Irving PD. That list is added to the owner's records request to Irving (`import-arrest-records` task 5.1).
- The site's arrest counts keep their meaning: arrests where the officer is the arresting officer.

With today's file, 34,622 of the 41,211 arrests get an arresting officer, the same number as today. Of today's linked arrests 34,495 keep their officer, none loses it, and 127 move from Arturo L Torres to Arturo Torres (design, Measured).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `arrest-records` (added by `import-arrest-records`, not yet archived): an officer is linked by the TCOLE ID on the arrest record; four roles; how a TCOLE ID is filled and saved; the TCOLE ID file; the badge number on the officer's row; new agency annotations; the badge report.

## Impact

- **Supabase migrations:** one forward migration: `arrest_agency_personnel.role`, the new unique key, the nullable `source_officer_name`, and the arrest views reading `arresting` links only. It is applied to the shared local database with `npx supabase migration up`; no reset is run.
- **Intake sources:** `sources/gov/irvingtx/arrests/` (`acquire.ts`, `arrest.ts`, `transform.ts`, `records.ts`, README). A new `data acquire gov/irvingtx/arrests` is needed: the normalized booking gains the four officers with their TCOLE IDs, and an older normalized file is rejected.
- **Shared code:** in the transform data context (`src/cli/transform/personnel-resolver.ts`, `source-transform.ts`): the lookup of an officer by TCOLE ID, the plain case of a badge, the filling of an officer entry and its saved match; the exact-name comparison in `src/shared/names/`; `PATCH` by name in `src/cli/import/artifacts/resolver-kit.ts`.
- **Workspace:** new saved matches under `state/intake/namespaces/gov/irvingtx/arrests/CallResult/`; `<state>/arrest-officer-tcole-ids.csv`; `<state>/arrest-badge-report.json`; an optional hand-placed `arrest-officer-tcole-ids.csv` beside `arrests.xlsx`.
- **Generated types:** the envelope types, for `ArrestAgencyPersonnel.role`.
- **Data reset:** none. The arrest tables are empty: the first import of the Irving workbook has not run. This change must be built before that import.
- **Production migration plan:** none of its own. The migration and the links reach production with the first arrest import of `import-arrest-records`.
- **Downstream contract (website, cross-repo note):** `agency_personnel.badge_number` is now filled for Irving and is already in the site's views. The arrest views keep their columns and their meaning. The site shows a finding's stored message and does not read codes.
- **Related changes:** `import-arrest-records` is rewritten to match (task 1.1). `shared-officer-matching` decision 19 loses its Irving row: the Irving arrest source no longer calls the name matching (task 1.2).
- **ADR:** ADR 0051 gets the roles and the link by TCOLE ID. ADR 0023 gets the new data context methods. ADR 0034 gets `PATCH` by name. ADR 0044 gets the files the transform writes.
