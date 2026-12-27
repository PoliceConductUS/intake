## 1. Records

- [x] 1.1 Rewrite `import-arrest-records` to match:
  - design D1: `arrest_agency_personnel` has `role` and holds arresting, assisting, transporting and booking officers; the line "One row per resolved officer of a booking";
  - design D2: an officer is linked by the TCOLE ID on the arrest record; `badge_number` is set by the Irving source for a plain-case badge and by the owner with `cache set`; remove "It is not copied to `agency_personnel.badge_number`, which only the roster fills" and "Intake never infers a number";
  - the requirement "Resolved officers are recorded links";
  - the requirement that says "Both SHALL be filled only from a source that maps numbers to named personnel. Intake SHALL NOT infer a number";
  - the counting rule of "Arrests without an identified officer are annotated";
  - the views: an officer's numbers come from `arresting` links;
  - task 5.1: the request to Irving PD also asks about every case of the badge report's list for Irving PD (`design.md` decision 8).
- [x] 1.2 In `shared-officer-matching`, remove the Irving row of decision 19 and its spec scenario "Irving arrests": `gov/irvingtx/arrests` no longer calls the name matching; it reads the saved name matches only. Change the "Later" item "Irving: arrest records that identify the officer, so that no name is looked up" to say what this change does.
- [x] 1.3 Add the roles and the link by TCOLE ID to ADR 0051; the new data context methods (the lookup by TCOLE ID, the plain case of a badge, the filling and its saved match) to ADR 0023; `PATCH` by name to ADR 0034; the two files the transform writes to ADR 0044.
- [x] 1.4 Write the cross-repo note for `policeconduct.org`: `agency_personnel.badge_number` is filled for Irving; the arrest views count `arresting` links.

## 2. Migration: roles

- [x] 2.1 Write SQL tests, then the forward migration: `arrest_agency_personnel.role` (`text not null`, with a check constraint for `arresting`, `assisting`, `transporting`, `booking`; no enum); unique `(arrest_id, agency_personnel_id, role)` in place of `(arrest_id, agency_personnel_id)`; `source_officer_name` nullable and not blank when present. Tests: one officer with three roles on one arrest is three rows; the same officer, arrest and role twice fails; a role outside the list fails.
- [x] 2.2 In the same migration, change the arrest views to read `arresting` links only. Test: an officer who is only the transporting officer of an arrest has no arrest counted.
- [x] 2.3 Apply the migration to the shared local database with no reset, then regenerate the envelope types. The arrest tables are empty, so the migration moves no data. Do not run `npm run supabase:reset`, `supabase db reset` or `data reset`: every worktree uses this one database. The steps, in this order:
  1. Confirm that no other session is mid-run: `pg_stat_activity` shows no session that is not idle, and no intake command, `supabase db` command or website build is running. When one is, wait; do not apply.
  2. Read-only check: `arrest` and `arrest_agency_personnel` have no rows. When either has a row, stop and report it. `npx supabase migration list` shows exactly one pending migration, the one of task 2.1. When it shows another, stop and report it.
  3. `npx supabase migration up`.
  4. `npm run generate:envelope-types`.
  5. Read-only check: `arrest_agency_personnel` has `role` and the new unique key, and `npx supabase migration list` shows no pending migration.

  The tests of tasks 2.1 and 2.2 run against a database built from every migration, which is the proof that the full set of migrations applies.

## 3. Acquire: the four officers and the TCOLE ID file

- [ ] 3.1 Test: `arrest.ts:normalizeWorkbook` keeps, for a booking, the arresting badge and name, the assisting and transporting name and badge, and the booking badge; "PATTERSON,KENNETH #1167" gives the name "PATTERSON,KENNETH" and the badge `1167`; "ATF-JENTRY YOST #5758 #X" gives the badge `X`; a cell with no `#` stops the acquire and names the row; `parseNormalizedArrest` rejects an older normalized booking. Then build it.
- [ ] 3.2 Test the placed TCOLE ID file (`design.md` decision 5): a `tcole_public_guid` of the placed file is on the officer of that booking and role in the normalized booking; with no placed file no officer has a TCOLE ID; a file that the transform wrote is accepted as it is; a row for a booking and role that the workbook does not have, two rows for one booking and role, a `badge` or `name` that is not the workbook's, and a `tcole_public_guid` that is not a number each stop the acquire and name the row; the placed file is read from the folder `arrests.xlsx` is read from; the workbook's bytes are unchanged. Then build it.
- [ ] 3.3 Update the source README: the TCOLE ID file as output and as input, the changed normalized booking, and that a new acquire is needed.

## 4. Shared code: the link, the plain case and the filling

- [x] 4.1 Test the exact-name comparison in `src/shared/names/`: same first and last name; capitals, accents and punctuation; spaces and hyphens in a last name; a suffix; no short name ("MATHEW" and Matthew), no initial; a name with no comma; "LOPEZ,ROBERTO JR." and "LOPEZ,ROBERTO JR" are one name. Then build it.
- [x] 4.2 Test the middle-initial rule (`design.md` decision 1, step 3): "TORRES,ARTURO L" and "TORRES,ARTURO" against Arturo Torres and Arturo L Torres; two officers with no middle name; a middle initial that fits nobody. Then build it.
- [x] 4.3 Test the holder rule and the plain case (`design.md` decision 1, steps 4 and 5): one name; a name whose cells are all inside another name's period is no holder, on one cell and on many; a cell on the first or the last date of the other name's period is inside it; the holder is no roster name (badge 1266); two names with the same period; names one after another (badge 1249, badge 1360); an officer who is the one holder of two badges (Lecroy's 1209 is the plain case and C2321 is not; Nash's 470 and R470 are both not); a badge value with a letter follows the same rules and no code reads the letter; only officers of the agency given are compared; nothing is saved. Then build it.
- [x] 4.4 Test the filling in the transform data context, against a test database (`design.md` decision 3), one test for each row of the table of decision 3 and:
  - a saved name match fills only when the name is no officer's name by the exact-name rule and the badge names no other officer; the saved name match of "ARTURO TORRES" on Arturo L Torres is not read for badge 1257 with "TORRES,ARTURO";
  - a filled match is saved as a `CallResult` of the source's namespace, keyed by the agency, the badge and the name as written, and a second run uses it and works nothing out, also when an officer with a fitting name was added;
  - an entry that gets no officer saves nothing, and a later run with the officer added fills it;
  - with the same workspace and an empty database loaded again, the same entries get the same TCOLE IDs from the saved matches;
  - saved matches are not changed: in a run where every entry has a saved match, the `CallResult` files of the namespace have the same count and the same content hash before and after; in a run that saves a new match, every file that was there before has the same content hash after, and none is gone;
  - the answer holds the row's source ID and the person's `PUBLIC_GUID`, the same on every run; a person with no `Personnel` record in `gov/texas/tcole` is not filled and is reported.
    Then build it, and add it to `TransformDataContext` in `source-transform.ts`.
- [x] 4.5 Test the lookup by TCOLE ID in the transform data context, against a test database: a `PUBLIC_GUID` identifies the person at the agency, found through the source-name mapping of the `Personnel` records of `gov/texas/tcole`; a person with two rows at the agency gives the row that started last; a `PUBLIC_GUID` of nobody at the agency stops the transform and names the booking, the role and the ID, before anything is written; `agency_personnel.badge_number` is not read: a row with a badge number and an entry with no TCOLE ID give no link; a TCOLE ID from the placed file that is another officer's than the saved match links by the file, leaves the saved match unchanged and is reported; the loaded links of the agency's arrests are read from the database and returned for each booking and role by the source's own ID, and none is changed (`design.md` decision 3, "A link that is loaded does not move"). Then build it.
- [x] 4.6 Test `PATCH` by name in `resolver-kit.ts:facadeSelectorOrIdResolver`: a mapped name updates only the fields given; an unmapped name fails and makes no ID; `PATCH` with a selector works as before. Then build it.
- [ ] 4.7 Add to `test/architecture.test.ts`: `sources/gov/irvingtx/arrests/` compares no names, does not call `resolvePersonnel`, and reads no `badge_number`, no saved match and no source-name mapping itself.

## 5. Transform: roles, links and badge numbers

- [ ] 5.1 Test: a booking gives one `ArrestAgencyPersonnel` record for each role whose officer has a TCOLE ID, with its `role` and `source_officer_name` as written (none for a booking officer); one officer in three roles gives three records; the record is named by the booking, the officer and the role; an officer with no TCOLE ID gives no record; a booking and role whose loaded link is another officer's gives the record of the run's officer under its own name, and no record changes or removes the loaded link, so the arrest has two links in that role. Then change `transform.ts` and `records.ts`, and remove the call of `resolvePersonnel`.
- [ ] 5.2 Test the badge number (`design.md` decision 2): a plain-case badge whose officer's row has an empty `badge_number` gives one `AgencyPersonnel` `PATCH` record, named by the source's own ID of the row, that sets only `badge_number`; a row whose `badge_number` has a value gives none, whether the value is the plain-case badge or another, and another value is in the report; a second run after `data up` gives no such record and an empty diff; every record the transform emits is in the namespace `gov/irvingtx/arrests`, and the only field it changes on a row that another source created is `badge_number`, on rows of the arresting agency.
- [ ] 5.3 Test: `ArrestProfiles` are built from the `arresting` links.
- [ ] 5.4 Test the findings of `design.md` decision 8: each code, its count and its message, letter for letter, for the arresting, assisting, transporting and booking officer; a count of zero gives no finding. Then build them.
- [ ] 5.5 Test: `arrest-badge-report.json` has what `design.md` decision 8 lists, has every number E1 to E18 of `design.md` as a total, and holds no canonical ID; it lists every booking and role whose loaded link names another officer than the run gives, or whose entry has no TCOLE ID in the run, with both officers, and the list is empty on a database with no arrests; the transform command writes it, and the source's transform writes no file. Then build it and log its totals.
- [ ] 5.6 Test the list for Irving PD in `arrest-badge-report.json` (`design.md` decision 8): one case of each kind, with its badge, names, cells and periods; an entry that has a TCOLE ID from the placed file is not on the list; two runs on the same file and database give the same list. Then build it and log the number of cases of each kind.
- [ ] 5.7 Test: the transform command writes `<state>/arrest-officer-tcole-ids.csv` with one row for each officer of each booking, the TCOLE ID the officer was linked with and `filled_by` as `design.md` decision 5 says; an officer with no TCOLE ID has both empty; the file holds no canonical ID; the file is accepted by acquire as it is, and a run with that file placed links the same officers. Then build it.
- [ ] 5.8 Update the source README: the interface, the invariants and the side effects.

## 6. Validation

- [ ] 6.1 Run `npx openspec validate link-arrests-by-badge --strict` and `npm run openspec:validate`.
- [ ] 6.2 Run `npx vitest run test/sources/gov/irvingtx/arrests` and the tests of sections 2 and 4.
- [ ] 6.3 Run `npm run validate`.

## 7. The practice run and the comparison, before any import

Sections 1 to 6 are done before this section. The owner runs task 7.1.

- [ ] 7.1 `npm run cli -- data acquire gov/irvingtx/arrests`. Confirm the acquire is complete before the transform.
- [ ] 7.2 The practice run: `data transform gov/irvingtx/arrests` with `INTAKE_WORKSPACE` set to a throwaway copy of the workspace. This run makes the first version of the TCOLE ID file. The steps, in this order:
  1. **Count E2 a second time before the run**: the pairs of a badge and a name as the cells of the workbook write them, with a script that uses none of intake's code. It is 756, or the work stops and the owner gets the pairs that differ.
  2. **Make the copy and prove it is the copy.** Copy the real workspace with `cp -R`. Before the run, print the resolved path (`realpath`) of `INTAKE_WORKSPACE` and of the real workspace. The run starts only when the two paths differ, the copy is not inside the real workspace, and no path inside the copy's `state/` is a link into the real workspace.
  3. **Hash the workspaces.** Before the run, write the list of files with the SHA-256 of each for `state/gov/irvingtx/arrests/` and `state/intake/namespaces/gov/irvingtx/arrests/` of the real workspace. In the copy, write the same list for `state/intake/namespaces/gov/irvingtx/arrests/CallResult/`, which holds the saved matches.
  4. **Record the roster.** Write down the `gov/texas/tcole` acquire folder that the database was loaded from, its date, and the number of Irving PD people the run compared against (E18). When the folder is not the acquire of 2026-08-25 or the number is not 496, stop: the owner gets both rosters' dates and row counts.
  5. **Run** the transform on the copy, with no placed TCOLE ID file.
  6. **Check the boundaries.** The two lists of the real workspace are the same after the run as before. Every file of the copy's list is in the copy after the run with the same SHA-256, and none is gone; report the number of saved matches the run added. Any other result fails the run: stop, and report the files that differ.
  7. **Compare the numbers.** Write one table with E1 to E18 of `design.md`: the expected number, the run's number from `arrest-badge-report.json` and `arrest-officer-tcole-ids.csv`, and equal or not equal. Also report, with no expected number: the number of cases of each kind in the list for Irving PD, and the number of bookings and roles whose loaded link is another officer's than the run's, which is 0 because no arrest is loaded.
  8. **Done or stop.** The task is done when every row of the table is equal. When any row is not equal, the work stops and goes to the owner with the table and the badges and rows that differ. The builder does not explain a difference, does not change an expected number, and does not go on to task 7.3.
- [ ] 7.3 Produce the list that compares the arresting links of the practice run with today's links: for each officer, arrests today and arrests after; every arrest that loses or changes its officer, with its badge and name; the arrests of "ARTURO TORRES" and "ARTURO L TORRES". The task is done when the list exists and E19 to E22 of `design.md` hold; when one does not, stop and give the owner the officers and arrests that differ:
  - today's side has exactly 330 officers and exactly 34,622 linked arrests (E19);
  - of those, exactly 34,452 keep their officer, 43 lose it and 127 change it (E20);
  - after the change exactly 34,579 arrests are linked, to 331 officers (E21);
  - exactly 291 officers have the same number of arrests today and after (E22).

  Show the owner the list, the TCOLE ID file and the report. Do not import before the owner has read them.

## 8. The owner's data commands

The owner runs these, in this order, on a database with no other rebuild in progress, and only when every number of task 7.2 is equal to its expected number, every check of task 7.3 holds, and the owner has read the TCOLE ID file, the report and the comparison.

- [ ] 8.1 Before the transform, record by read-only queries the numbers and row hashes that task 8.4 compares with: the number of `personnel` rows and of `agency_personnel` rows, in all and at Irving PD; a hash of every `personnel` row; a hash of every `agency_personnel` row over every column but `badge_number`; the `badge_number` of every row of Irving PD. Confirm that the mutation chain has nothing pending from another source; when it has, stop. Then `npm run cli -- data transform gov/irvingtx/arrests`, then `npm run cli -- data generate gov/irvingtx/arrests`. Inspect the changes: they hold only records of `gov/irvingtx/arrests` and `badge_number` on `agency_personnel` rows of Irving PD whose `badge_number` was empty. When they hold anything else, stop before `data up` and report the records. Then `npm run cli -- data up`. This saves the matches in the workspace, and writes the badge numbers and the arrest links to the database.
- [ ] 8.2 Add the list for Irving PD from `arrest-badge-report.json` to the records request of `import-arrest-records` task 5.1 before the owner sends it.
- [ ] 8.3 For each answer of Irving PD about an officer entry that has no TCOLE ID, and each other such entry the owner can fill: the TCOLE ID on those rows of a placed copy of `arrest-officer-tcole-ids.csv`, then task 7.1 and task 8.1 again. For a badge number: the `cache set` command of `design.md` decision 2, such as badge 1020 for Kenneth D Stump, then `npm run cli -- data generate gov/texas/tcole` and `npm run cli -- data up`. Do not change or empty the TCOLE ID of a booking and role that is already linked: that is not a supported correction (`design.md` Non-Goals; owner, 2026-12-27: "correcting matches retroactivley is out of scope for 2026"). After each run, read the report's list of bookings and roles whose loaded link is another officer's than the run's; it is empty when only empty entries were filled.
- [ ] 8.4 Assert integrity: every `arrest_agency_personnel.agency_personnel_id` resolves and is a row of the arrest's agency; every link is the row of the person whose `PUBLIC_GUID` is on that officer's row of `<state>/arrest-officer-tcole-ids.csv`, and every row of that file with a TCOLE ID has its link; Arturo Torres has badge number 1257 and 127 `arresting` links, and Arturo L Torres has badge number 1268 and 217; the annotation counts equal the report's; a repeated transform and generate give an empty diff. Assert the numbers that must not change (`design.md` decision 9), against what task 8.1 recorded and the list of task 7.3: the number of `personnel` rows and of `agency_personnel` rows, in all and at Irving PD, is the same; every `personnel` row has the same hash; every `agency_personnel` row has the same hash over every column but `badge_number`; `badge_number` changed only on rows of Irving PD and only from empty, on 323 rows; Irving PD has 41,211 arrests; every officer has in `site_arrest_coverage.arrest_count` the number the list of task 7.3 gives after the change. The arrest-count checks are made after the first run of task 8.1 and before task 8.3. Any difference: stop and report the rows.
