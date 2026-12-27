## 1. Approval and records

- [ ] 1.1 Get the owner's answer to open question 1 of `design.md`, on one card with its example. Record the answer in `design.md` with its date, and change the spec and these tasks when the answer is not the option marked Recommended. The questions under "For the main session, not the owner" that are marked "Waits for the owner's answer on the mechanism" are settled after that answer and before approval.
- [ ] 1.2 Rewrite `import-arrest-records` to match:
  - design D1: `arrest_agency_personnel` has `role` and holds arresting, assisting, transporting and booking officers; the line "One row per resolved officer of a booking";
  - design D2: officers are identified by badge, TCOLE ID, employee ID and name, in that order; a badge's officer is a link in the cache, and `badge_number` is written from the link; remove "It is not copied to `agency_personnel.badge_number`, which only the roster fills" and "Intake never infers a number";
  - the requirement "Resolved officers are recorded links";
  - the requirement that says "Both SHALL be filled only from a source that maps numbers to named personnel. Intake SHALL NOT infer a number";
  - the counting rule of "Arrests without an identified officer are annotated";
  - the views: an officer's numbers come from `arresting` links;
  - task 5.1: the request to Irving PD also asks about every case of the badge report's list for Irving PD (`design.md` decision 8).
- [ ] 1.3 In `shared-officer-matching`, change the Irving row of decision 19 and its spec scenario "Irving arrests": the name is looked up only when badge, TCOLE ID and employee ID identify nobody. Change the "Later" item "Irving: arrest records that identify the officer, so that no name is looked up" to say what this change does.
- [ ] 1.4 Add the roles and the order to ADR 0051; the new data context methods, the link by badge and the lookup by TCOLE ID to ADR 0023; `PATCH` by name to ADR 0034; the two files the transform writes to ADR 0044.
- [ ] 1.5 Write the cross-repo note for `policeconduct.org`: `agency_personnel.badge_number` is filled for Irving's linked badges; the arrest views count `arresting` links.

## 2. Counts for the owner before any import

- [ ] 2.1 After tasks 3 to 6 and step 8.1, the practice run: `data transform gov/irvingtx/arrests` with `INTAKE_WORKSPACE` set to a throwaway copy of the workspace. The steps, in this order:
  1. **Settle E1 and E2 before the run**, by the method under "Expected numbers of the practice run" in `design.md`: the rows and distinct badges of the acquired `arrest-officer-badges.csv`, and the same two numbers from a second script that uses none of intake's code. The two counts are equal, or the work stops and the owner gets the pairs that differ. Record the settled numbers in `design.md` and commit it before the run. When they are not 756 and 490, the owner gets the pairs and badges that make the difference, and the run waits for the owner's answer.
  2. **Make the copy and prove it is the copy.** Copy the real workspace with `cp -R`. Before the run, print the resolved path (`realpath`) of `INTAKE_WORKSPACE` and of the real workspace. The run starts only when the two paths differ, the copy is not inside the real workspace, and no path inside the copy's `state/` is a link into the real workspace.
  3. **Hash the real workspace.** Before the run, write the list of files with the SHA-256 of each for `state/gov/irvingtx/arrests/` and `state/intake/namespaces/gov/irvingtx/arrests/` of the real workspace. In the copy, write the same list for the saved name matches: the officer matcher's call results with a succeeded outcome, under `state/intake/namespaces/gov/irvingtx/arrests/CallResult/`.
  4. **Record the roster.** Write down the `gov/texas/tcole` acquire folder that the database was loaded from, its date, and the number of Irving PD people the run compared against (E22). When the folder is not the acquire of 2026-08-25 or the number is not 496, stop: the owner gets both rosters' dates and row counts.
  5. **Run** the transform on the copy.
  6. **Check the boundaries.** The two lists of the real workspace are the same after the run as before. Every saved name match of the copy's list is in the copy after the run with the same SHA-256, and none is gone; report the number of matches the run added. Any other result fails the run: stop, and report the files that differ.
  7. **Compare the numbers.** Write one table with E1 to E22 of `design.md`: the expected number, the run's number from `arrest-badge-report.json` and `arrest-officer-badges.csv`, and equal or not equal. Also report, with no expected number: badges with more than one name; the number of cases of each kind in the list for Irving PD; for each role, bookings linked by the name step and bookings not linked.
  8. **Done or stop.** The task is done when every row of the table is equal. When any row is not equal, the work stops and goes to the owner with the table and the badges and rows that differ. The builder does not explain a difference, does not change an expected number, and does not go on to task 2.2.
- [ ] 2.2 Produce the list that compares the arresting links of the practice run with today's links: for each officer, arrests today and arrests after; whether the officer's badge and saved name match agree (`design.md` decision 10); every officer who gains or loses arrests; the arrests of "ARTURO TORRES" and "ARTURO L TORRES". The task is done when the list exists and all of these hold; when one does not, stop and give the owner the officers that differ:
  - today's side has exactly 330 officers and exactly 34,622 linked arrests;
  - every officer whose badge and saved name match agree has the same number of arrests today and after.

  Show the owner the list. Do not import before the owner has read it.

## 3. Migration: roles

- [ ] 3.1 Write SQL tests, then the forward migration: `arrest_agency_personnel.role` (`text not null`, with a check constraint for `arresting`, `assisting`, `transporting`, `booking`; no enum); unique `(arrest_id, agency_personnel_id, role)` in place of `(arrest_id, agency_personnel_id)`; `source_officer_name` nullable and not blank when present. Tests: one officer with three roles on one arrest is three rows; the same officer, arrest and role twice fails; a role outside the list fails.
- [ ] 3.2 In the same migration, change the arrest views to read `arresting` links only. Test: an officer who is only the transporting officer of an arrest has no arrest counted.
- [ ] 3.3 Apply the migration to the shared local database with no reset, then regenerate the envelope types. The arrest tables are empty, so the migration moves no data. Do not run `npm run supabase:reset`, `supabase db reset` or `data reset`: every worktree uses this one database. The steps, in this order:
  1. Confirm that no other session is mid-run: `pg_stat_activity` shows no session that is not idle, and no intake command, `supabase db` command or website build is running. When one is, wait; do not apply.
  2. Read-only check: `arrest` and `arrest_agency_personnel` have no rows. When either has a row, stop and report it. `npx supabase migration list` shows exactly one pending migration, the one of task 3.1. When it shows another, stop and report it.
  3. `npx supabase migration up`.
  4. `npm run generate:envelope-types`.
  5. Read-only check: `arrest_agency_personnel` has `role` and the new unique key, and `npx supabase migration list` shows no pending migration.

  The tests of tasks 3.1 and 3.2 run against a database built from every migration, which is the proof that the full set of migrations applies.

## 4. Acquire: the four officers and the badge list file

- [ ] 4.1 Test: `arrest.ts:normalizeWorkbook` keeps, for a booking, the arresting badge and name, the assisting and transporting name and badge, and the booking badge; "PATTERSON,KENNETH #1167" gives the name "PATTERSON,KENNETH" and the badge `1167`; "ATF-JENTRY YOST #5758 #X" gives the badge `X`; a cell with no `#` stops the acquire and names the row; `parseNormalizedArrest` rejects an older normalized booking. Then build it.
- [ ] 4.2 Test: acquire writes `arrest-officer-badges.csv` with the columns of `design.md` decision 4 and one row for each badge and name, with its number of cells and the first and last `Arrest_Date`; pairs from D and E and from N and O; none from P; "MALONE,KARLI" and "MALONE, KARLI" are one name; a badge with two names; a badge with a letter; with no placed file, `tcole_public_guid` and `set` are empty. Then build it.
- [ ] 4.3 Test the placed badge list (`design.md` decision 4): a `tcole_public_guid` of the placed file is copied to the rows of its badge with `set` `entered`; a file that the transform wrote is accepted as it is; a row whose badge and name are not in the workbook, two TCOLE IDs on one badge, and a `tcole_public_guid` that is not a number each stop the acquire and name the row; the placed file is read from the folder `arrests.xlsx` is read from. Then build it.
- [ ] 4.4 Update the source README: the badge list file as output and as input, the changed normalized booking, and that a new acquire is needed.

## 5. Shared code: the order, the link and the first derivation

- [ ] 5.1 Test the exact-name comparison in `src/shared/names/`: same first and last name; capitals, accents and punctuation; spaces and hyphens in a last name; a suffix; no short name ("MATHEW" and Matthew), no initial; a name with no comma. Then build it.
- [ ] 5.2 Test the middle-initial rule (`design.md` decision 4, step 3): "TORRES,ARTURO L" and "TORRES,ARTURO" against Arturo Torres and Arturo L Torres; two officers with no middle name; a middle initial that fits nobody. Then build it.
- [ ] 5.3 Test the holder rule (`design.md` decision 4, step 4): one name; a name whose cells are all inside another name's period is no holder, on one cell and on many; a cell on the first or the last date of the other name's period is inside it; the holder is no roster name and a name inside its period is (badge 1266), so no officer; two names with the same period, so no officer; names one after another, so more than one holder and no officer, when one of them is a roster name (badge 1249) and when two are (badge 1360). Then build it.
- [ ] 5.4 Test the derivation in the transform data context, against a test database: a badge that has a link is not derived; an officer who has a linked badge gets no derived badge; a derived badge gets its link in the source-name mapping in that run, as `badge:<badge>` of kind `AgencyPersonnel` in the source's namespace, and a second run reads no name for it; an officer who is the one holder of two badges (`design.md` decision 4, step 5: Lecroy's 1209 is derived and C2321 is not; Nash's 470 and R470 are both not derived); a badge value with a letter follows the same rules and no code reads the letter; only officers of the agency given are compared; no officer saves nothing, and a later run with the officer added derives it. Then build it.
- [ ] 5.5 Test the order in the transform data context, against a test database:
  - a badge with a link identifies the linked officer, and no name is read, also when a saved name match names another officer;
  - a badge with no link and a TCOLE ID in the badge list identifies the person at the agency with that `PUBLIC_GUID`, found through the source-name mapping of the `Personnel` records of `gov/texas/tcole`, and the link is saved; a `PUBLIC_GUID` of nobody at the agency identifies nobody and saves nothing;
  - a badge with a link and the TCOLE ID of another officer in the badge list stops the transform and names the badge and both TCOLE IDs; the TCOLE ID of the linked officer changes nothing;
  - a badge with no link and no TCOLE ID goes to the name step, which reads and saves matches as `resolvePersonnel` does today;
  - a badge only, with no link, identifies nobody;
  - `agency_personnel.badge_number` is not read: a row with a badge and no link is not found by the badge;
  - a person with two rows at the agency: the row that started last;
  - the links survive a rebuilt database: with the same workspace and an empty database loaded again, the same links are found and no name is read;
  - the answer is the row's source ID, the same on every run;
  - saved name matches are not changed: in a run where every name has a linked badge or a saved match, the saved matches of the namespace have the same count and the same content hash before and after; in a run that saves a new match, every match that was there before has the same content hash after, and none is gone.
    Then build it, and add it to `TransformDataContext` in `source-transform.ts`.
- [ ] 5.6 Test `PATCH` by name in `resolver-kit.ts:facadeSelectorOrIdResolver`: a mapped name updates only the fields given; an unmapped name fails and makes no ID; `PATCH` with a selector works as before. Then build it.
- [ ] 5.7 Test `cache alias --existing-namespace` (`design.md` decision 6, open question 1): the new name in the command's namespace maps to the record of the existing source ID in the other namespace; a missing existing mapping fails and writes nothing; a new name that maps to another record fails; without the option the command works as before. Then build it, and update `src/cli/cache/README.md`.
- [ ] 5.8 Add to `test/architecture.test.ts`: `sources/gov/irvingtx/arrests/` compares no names and reads no `badge_number` and no source-name mapping itself.

## 6. Transform: roles, links and badges

- [ ] 6.1 Test: a booking gives one `ArrestAgencyPersonnel` record for each role whose officer is identified, with its `role` and `source_officer_name` as written (none for a booking officer); one badge in three roles gives three records; the record is named by the booking, the officer and the role (`design.md` decision 7); a booking whose badge has an officer and whose name is another officer's links the badge's officer. Then change `transform.ts` and `records.ts`.
- [ ] 6.2 Test: each linked badge gives one `AgencyPersonnel` `PATCH` record, named by the link's source name, that sets only `badge_number`; a badge with no link gives none; a second run after `data up` gives the same records, the same links and an empty diff; every record the transform emits is in the namespace `gov/irvingtx/arrests`, and the only field it changes on a row that another source created is `badge_number`, on rows of the arresting agency.
- [ ] 6.3 Test: `ArrestProfiles` are built from the `arresting` links.
- [ ] 6.4 Test the findings of `design.md` decision 8: each code, its count and its message, letter for letter, for the arresting, assisting, transporting and booking officer and for badges with no officer; a count of zero gives no finding; a booking whose badge and name are two officers gives no finding. Then build them.
- [ ] 6.5 Test: `arrest-badge-report.json` has what `design.md` decision 8 lists, has every number E1 to E22 of `design.md` as a total, and holds no canonical ID; the transform command writes it, and the source's transform writes no file. Then build it and log its totals.
- [ ] 6.6 Test the list for Irving PD in `arrest-badge-report.json` (`design.md` decision 8): one case of each kind, with its badge, names, cells and periods; a badge that has a link is not on the list as a badge with more than one holder or with a holder that is no roster name; two runs on the same file and database give the same list. Then build it and log the number of cases of each kind.
- [ ] 6.7 Test: the transform writes `<state>/arrest-officer-badges.csv` with the rows of the acquired list, and for every linked badge the officer's `PUBLIC_GUID` and `derived` or `entered`; a badge with no link has both empty; the file holds no canonical ID; the transform command writes it. Then build it.
- [ ] 6.8 Update the source README: the interface, the invariants and the side effects.

## 7. Validation

- [ ] 7.1 Run `npx openspec validate link-arrests-by-badge --strict` and `npm run openspec:validate`.
- [ ] 7.2 Run `npx vitest run test/sources/gov/irvingtx/arrests` and the tests of tasks 3 and 5.
- [ ] 7.3 Run `npm run validate`.

## 8. The owner's data commands

The owner runs these, in this order, on a database with no other rebuild in progress.

- [ ] 8.1 `npm run cli -- data acquire gov/irvingtx/arrests`. Confirm the acquire is complete before the transform.
- [ ] 8.2 Tasks 2.1 and 2.2 on a throwaway copy of the workspace. Go on only when every number of task 2.1 is equal to its expected number and both checks of task 2.2 hold. The owner reads the report and the comparison.
- [ ] 8.3 Before the transform, record by read-only queries the numbers and row hashes that task 8.6 compares with: the number of `personnel` rows and of `agency_personnel` rows, in all and at Irving PD; a hash of every `personnel` row; a hash of every `agency_personnel` row over every column but `badge_number`. Confirm that the mutation chain has nothing pending from another source; when it has, stop. Then `npm run cli -- data transform gov/irvingtx/arrests`, then `npm run cli -- data generate gov/irvingtx/arrests`. Inspect the changes: they hold only records of `gov/irvingtx/arrests` and `badge_number` on `agency_personnel` rows of Irving PD. When they hold anything else, stop before `data up` and report the records. Then `npm run cli -- data up`. This writes the links to the cache, and the badges and the arrest links to the database.
- [ ] 8.4 Add the list for Irving PD from `arrest-badge-report.json` to the records request of `import-arrest-records` task 5.1 before the owner sends it.
- [ ] 8.5 For each badge that Irving PD answers and each other badge the owner wants to add, the `cache alias` command of `design.md` decision 6, such as badge 1020 for Kenneth D Stump, or the TCOLE ID in a placed copy of `arrest-officer-badges.csv` and step 8.1 again. Then step 8.3 again.
- [ ] 8.6 Assert integrity: every `arrest_agency_personnel.agency_personnel_id` resolves and is a row of the arrest's agency; no two people at Irving hold one `badge_number`; every `badge_number` at Irving is the badge of a link to that row; Arturo Torres has badge 1257 and Arturo L Torres has badge 1268, and each has only the `arresting` links of their own badge; Kenneth D Stump has badge 1020 and its links; the annotation counts equal the report's; a repeated transform and generate give an empty diff. Assert the numbers that must not change (`design.md` decision 10), against what step 8.3 recorded and the list of task 2.2: the number of `personnel` rows and of `agency_personnel` rows, in all and at Irving PD, is the same; every `personnel` row has the same hash; every `agency_personnel` row has the same hash over every column but `badge_number`, and `badge_number` changed only on rows of Irving PD; Irving PD has 41,211 arrests; every officer whose badge and saved name match agree has in `site_arrest_coverage.arrest_count` the officer's arrests today; every other officer has the count the list gives after the change. The two arrest-count checks are made after the first run of step 8.3 and before step 8.5, which adds badges that the list of task 2.2 does not have. Any difference: stop and report the rows.
