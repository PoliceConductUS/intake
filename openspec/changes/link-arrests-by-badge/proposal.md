## Why

Irving's arrest file names up to four officers on every row: the arresting officer (a badge number and a name), an assisting officer, a transporting officer and a booking officer. Intake links only the arresting officer, and only by name. Two names can then land on one officer: "ARTURO TORRES" (badge 1257) and "ARTURO L TORRES" (badge 1268) are both linked to Arturo L Torres, and the officer named Arturo Torres has no arrests. The owner called this "bad" on 2026-12-24 and asked for "some way to detect when this happens".

Owner decisions, 2026-12-26:

- "use the badge list to link officers".
- "I think that needs to come out of irvingtx source in some way - the file needs to be part of an acquire,etc - everything follows the same workflow".
- "it can be input, but the first version can and should be derrived from the existing doc - adding more can be done via cache and the cli, right? the matching going forward needs to be by source id, not name - only the initial matching is by name".
- "show the badge on the officer in the database".
- "there is already a way to cache a property for a record".
- "going forward, arrests can match on badge number, TCOLE ID, employee id, and then name, in that order".
- "it should include linking N officers with various roles like arresting, assisting, et al".
- On a badge with more than one name: "I assume badge numbers can be reissued but only one is active at a time - in this case, does the data support that? if not, if they have overlapping service time for example, they don't set wagners badge number since it is only one instance". Then, asked "A badge has one holder at a time. A name that appears on a badge only inside another name's period (Wagner's 1 row on badge 1266) does not set the badge. The holder is the name whose rows cover the period.": "Yes, that rule".
- On badge 1249, whose earlier names "HOPSON,SABINE" and "BROWN,SABINE" are no roster names: "Sabine may have started after the data from TCOLE was sent, I suspect that is the issue and will continue to happen. Since there is no name to match it to, what do you think you should do?"
- On an officer seen with more than one badge: "how the fuck would I know which one is correct? 1289 matches the badge number pattern - I have no idea about C or R prefixes I will have to send that to Irving - same for sabine - so now I need one more bit of output from this task - a data request to Irving PD asking about every single data error in the arrest or other data supplied by irving pd so these issues can be resolved by them" The main session reads the two answers as: intake does not decide a case the file cannot settle; such a case goes on a list for Irving PD (design decision 4, step 5, and decision 8).
- On two officers with one first and last name: "middle initial decides, but also are you 100% sure that they are two different people? they sound like the same person and the records use middle initial inconsistently". They are two people (design, Measured).

## What Changes

- The badge is stored on the officer: `agency_personnel.badge_number`. That column is the one place that says which officer a badge names.
- An arrest's officers are identified, always within the agency, by the first of: badge number, TCOLE ID, employee ID, name. Irving's file carries a badge and a name. The name step is the existing name matching with its saved matches, unchanged.
- **BREAKING:** `arrest_agency_personnel` gains `role` (`arresting`, `assisting`, `transporting`, `booking`). One row is one officer in one role on one arrest. `source_officer_name` becomes nullable, because the booking officer is given by badge only. The tables are empty.
- `data acquire gov/irvingtx/arrests` writes the badge list: each badge with the names written beside it, the number of cells for each name, and the first and last arrest date of those cells.
- `data transform gov/irvingtx/arrests` derives the officer of a badge that no officer has yet, once, from the names on the badge list, and only in the plain case: one holder, who is one roster officer seen with one badge (design decision 4). It emits the badge as a partial update of the officer's row.
- The owner adds or corrects a badge with the existing `cache set <namespace> AgencyPersonnel <source-id> badge_number <value> --message "..."` on the officer's roster record. No new command and no new option.
- Annotations, one for each agency with a count: badge numbers with no officer, and, for each role, arrests whose officer is not matched (design decision 8).
- A report in the source's state folder lists every badge with its names and what became of it. It holds the list of cases that wait for Irving PD, which is added to the owner's records request to Irving (`import-arrest-records` task 5.1).
- The site's arrest counts keep their meaning: arrests where the officer is the arresting officer.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `arrest-records` (added by `import-arrest-records`, not yet archived): officers are identified by badge first and name last; four roles; the badge on the officer's row; new agency annotations; the badge report.

## Impact

- **Supabase migrations:** one forward migration: `arrest_agency_personnel.role`, the new unique key, the nullable `source_officer_name`, and the arrest views reading `arresting` links only.
- **Intake sources:** `sources/gov/irvingtx/arrests/` (`acquire.ts`, `arrest.ts`, `transform.ts`, `records.ts`, README). A new `data acquire gov/irvingtx/arrests` is needed: the normalized booking gains the four officers, and an older normalized file is rejected.
- **Shared code:** the order and the first derivation of a badge in the transform data context (`src/cli/transform/personnel-resolver.ts`, `source-transform.ts`); the exact-name comparison in `src/shared/names/`; `PATCH` by name in `src/cli/import/artifacts/resolver-kit.ts`. No change to `src/cli/cache/`.
- **Generated types:** the envelope types, for `ArrestAgencyPersonnel.role`.
- **Data reset:** none. The arrest tables are empty: the first import of the Irving workbook has not run. This change must be built before that import.
- **Production migration plan:** none of its own. The migration and the links reach production with the first arrest import of `import-arrest-records`.
- **Downstream contract (website, cross-repo note):** `agency_personnel.badge_number` is now filled for Irving and is already in the site's views. The arrest views keep their columns and their meaning. The site shows a finding's stored message and does not read codes.
- **Related changes:** `import-arrest-records` is rewritten to match (task 1.2): design D1 and D2, the requirement "Resolved officers are recorded links", the requirement that says "Intake SHALL NOT infer a number", and the views. `shared-officer-matching` decision 19 keeps its Irving row as the last step of the order (task 1.3).
- **ADR:** ADR 0051 gets the roles and the order. ADR 0023 gets the new data context methods. ADR 0034 gets `PATCH` by name.
