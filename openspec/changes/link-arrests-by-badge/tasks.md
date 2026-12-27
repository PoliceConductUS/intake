## 1. Approval and records

- [ ] 1.1 Get the owner's answer to open question 1 of `design.md`, on one card with its example. Record the answer in `design.md` with its date, and change the spec and these tasks when the answer is not the option marked Recommended. The main session settles the questions under "For the main session, not the owner", the last one before approval.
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

- [ ] 2.1 After tasks 3 to 6, run `data transform gov/irvingtx/arrests` with `INTAKE_WORKSPACE` set to a throwaway copy of the workspace. The links of this run are written to the copy only. Report from `arrest-badge-report.json` and `arrest-officer-badges.csv`: badges with a link and with none; badges with more than one name; badges with more than one holder and which of their names are roster names; officers who are the one holder of more than one badge; the number of cases of each kind in the list for Irving PD; for each role, bookings linked by badge, linked by name, and not linked. Compare with the counts under Measured in `design.md` and explain every difference, including 756 against 757 pairs and the 323 badges that are set.
- [ ] 2.2 Compare the arresting links of that run with today's links (330 officers, 34,622 linked arrests): for each officer, arrests today and arrests after; every officer who gains or loses arrests; the arrests of "ARTURO TORRES" and "ARTURO L TORRES". Show the owner the list. Do not import before the owner has read it.

## 3. Migration: roles

- [ ] 3.1 Write SQL tests, then the forward migration: `arrest_agency_personnel.role` (`text not null`, one of `arresting`, `assisting`, `transporting`, `booking`); unique `(arrest_id, agency_personnel_id, role)` in place of `(arrest_id, agency_personnel_id)`; `source_officer_name` nullable and not blank when present. Tests: one officer with three roles on one arrest is three rows; the same officer, arrest and role twice fails; a role outside the list fails.
- [ ] 3.2 In the same migration, change the arrest views to read `arresting` links only. Test: an officer who is only the transporting officer of an arrest has no arrest counted.
- [ ] 3.3 Run `npm run supabase:reset` and regenerate the envelope types.

## 4. Acquire: the four officers and the badge list file

- [ ] 4.1 Test: `arrest.ts:normalizeWorkbook` keeps, for a booking, the arresting badge and name, the assisting and transporting name and badge, and the booking badge; "PATTERSON,KENNETH #1167" gives the name "PATTERSON,KENNETH" and the badge `1167`; "ATF-JENTRY YOST #5758 #X" gives the badge `X`; a cell with no `#` stops the acquire and names the row; `parseNormalizedArrest` rejects an older normalized booking. Then build it.
- [ ] 4.2 Test: acquire writes `arrest-officer-badges.csv` with the columns of `design.md` decision 4 and one row for each badge and name, with its number of cells and the first and last `Arrest_Date`; pairs from D and E and from N and O; none from P; "MALONE,KARLI" and "MALONE, KARLI" are one name; a badge with two names; a badge with a letter; with no placed file, `tcole_public_guid` and `set` are empty. Then build it.
- [ ] 4.3 Test the placed badge list (`design.md` decision 4): a `tcole_public_guid` of the placed file is copied to the rows of its badge with `set` `entered`; a file that the transform wrote is accepted as it is; a row whose badge and name are not in the workbook, two TCOLE IDs on one badge, and a `tcole_public_guid` that is not a number each stop the acquire and name the row. Then build it.
- [ ] 4.4 Update the source README: the badge list file as output and as input, the changed normalized booking, and that a new acquire is needed.

## 5. Shared code: the order, the link and the first derivation

- [ ] 5.1 Test the exact-name comparison in `src/shared/names/`: same first and last name; capitals, accents and punctuation; spaces and hyphens in a last name; a suffix; no short name ("MATHEW" and Matthew), no initial; a name with no comma. Then build it.
- [ ] 5.2 Test the middle-initial rule (`design.md` decision 4, step 3): "TORRES,ARTURO L" and "TORRES,ARTURO" against Arturo Torres and Arturo L Torres; two officers with no middle name; a middle initial that fits nobody. Then build it.
- [ ] 5.3 Test the holder rule (`design.md` decision 4, step 4): one name; a name whose cells are all inside another name's period is no holder, on one cell and on many; a cell on the first or the last date of the other name's period is inside it; the holder is no roster name and a name inside its period is (badge 1266), so no officer; two names with the same period, so no officer; names one after another, so more than one holder and no officer, when one of them is a roster name (badge 1249) and when two are (badge 1360). Then build it.
- [ ] 5.4 Test the derivation in the transform data context, against a test database: a badge that has a link is not derived; an officer who has a linked badge gets no derived badge; a derived badge gets its link in the source-name mapping in that run, as `badge:<badge>` of kind `AgencyPersonnel` in the source's namespace, and a second run reads no name for it; an officer who is the one holder of two badges (`design.md` decision 4, step 5: Lecroy's 1209 is derived and C2321 is not; Nash's 470 and R470 are both not derived); a badge value with a letter follows the same rules and no code reads the letter; only officers of the agency given are compared; no officer saves nothing, and a later run with the officer added derives it. Then build it.
- [ ] 5.5 Test the order in the transform data context, against a test database:
  - a badge with a link identifies the linked officer, and no name is read, also when a saved name match names another officer;
  - a badge with no link and a TCOLE ID in the badge list identifies the person at the agency with that `PUBLIC_GUID`, and the link is saved; a `PUBLIC_GUID` of nobody at the agency identifies nobody and saves nothing;
  - a badge with a link and the TCOLE ID of another officer in the badge list stops the transform and names the badge and both TCOLE IDs; the TCOLE ID of the linked officer changes nothing;
  - a badge with no link and no TCOLE ID goes to the name step, which reads and saves matches as `resolvePersonnel` does today;
  - a badge only, with no link, identifies nobody;
  - `agency_personnel.badge_number` is not read: a row with a badge and no link is not found by the badge;
  - a person with two rows at the agency: the row that started last;
  - the links survive a rebuilt database: with the same workspace and an empty database loaded again, the same links are found and no name is read;
  - the answer is the row's source ID, the same on every run.
    Then build it, and add it to `TransformDataContext` in `source-transform.ts`.
- [ ] 5.6 Test `PATCH` by name in `resolver-kit.ts:facadeSelectorOrIdResolver`: a mapped name updates only the fields given; an unmapped name fails and makes no ID; `PATCH` with a selector works as before. Then build it.
- [ ] 5.7 Test `cache alias --existing-namespace` (`design.md` decision 6, open question 1): the new name in the command's namespace maps to the record of the existing source ID in the other namespace; a missing existing mapping fails and writes nothing; a new name that maps to another record fails; without the option the command works as before. Then build it, and update `src/cli/cache/README.md`.
- [ ] 5.8 Add to `test/architecture.test.ts`: `sources/gov/irvingtx/arrests/` compares no names and reads no `badge_number` and no source-name mapping itself.

## 6. Transform: roles, links and badges

- [ ] 6.1 Test: a booking gives one `ArrestAgencyPersonnel` record for each role whose officer is identified, with its `role` and `source_officer_name` as written (none for a booking officer); one badge in three roles gives three records; the record is named by the booking, the officer and the role (`design.md` decision 7); a booking whose badge has an officer and whose name is another officer's links the badge's officer. Then change `transform.ts` and `records.ts`.
- [ ] 6.2 Test: each linked badge gives one `AgencyPersonnel` `PATCH` record, named by the link's source name, that sets only `badge_number`; a badge with no link gives none; a second run after `data up` gives the same records, the same links and an empty diff.
- [ ] 6.3 Test: `ArrestProfiles` are built from the `arresting` links.
- [ ] 6.4 Test the findings of `design.md` decision 8: each code, its count and its message, letter for letter, for the arresting, assisting, transporting and booking officer and for badges with no officer; a count of zero gives no finding; a booking whose badge and name are two officers gives no finding. Then build them.
- [ ] 6.5 Test: `arrest-badge-report.json` has what `design.md` decision 8 lists and holds no canonical ID. Then build it and log its totals.
- [ ] 6.6 Test the list for Irving PD in `arrest-badge-report.json` (`design.md` decision 8): one case of each kind, with its badge, names, cells and periods; a badge that has a link is not on the list as a badge with more than one holder or with a holder that is no roster name; two runs on the same file and database give the same list. Then build it and log the number of cases of each kind.
- [ ] 6.7 Test: the transform writes `<state>/arrest-officer-badges.csv` with the rows of the acquired list, and for every linked badge the officer's `PUBLIC_GUID` and `derived` or `entered`; a badge with no link has both empty; the file holds no canonical ID. Then build it.
- [ ] 6.8 Update the source README: the interface, the invariants and the side effects.

## 7. Validation

- [ ] 7.1 Run `npx openspec validate link-arrests-by-badge --strict` and `npm run openspec:validate`.
- [ ] 7.2 Run `npx vitest run test/sources/gov/irvingtx/arrests` and the tests of tasks 3 and 5.
- [ ] 7.3 Run `npm run validate`.

## 8. The owner's data commands

The owner runs these, in this order, on a database with no other rebuild in progress.

- [ ] 8.1 `npm run cli -- data acquire gov/irvingtx/arrests`. Confirm the acquire is complete before the transform.
- [ ] 8.2 Tasks 2.1 and 2.2 on a throwaway copy of the workspace. The owner reads the report and the comparison.
- [ ] 8.3 `npm run cli -- data transform gov/irvingtx/arrests`, then `npm run cli -- data generate gov/irvingtx/arrests`. Inspect the changes. Then `npm run cli -- data up`. This writes the links to the cache, and the badges and the arrest links to the database.
- [ ] 8.4 Add the list for Irving PD from `arrest-badge-report.json` to the records request of `import-arrest-records` task 5.1 before the owner sends it.
- [ ] 8.5 For each badge that Irving PD answers and each other badge the owner wants to add, the `cache alias` command of `design.md` decision 6, such as badge 1020 for Kenneth D Stump, or the TCOLE ID in a placed copy of `arrest-officer-badges.csv` and step 8.1 again. Then step 8.3 again.
- [ ] 8.6 Assert integrity: every `arrest_agency_personnel.agency_personnel_id` resolves and is a row of the arrest's agency; no two people at Irving hold one `badge_number`; every `badge_number` at Irving is the badge of a link to that row; Arturo Torres has badge 1257 and Arturo L Torres has badge 1268, and each has only the `arresting` links of their own badge; Kenneth D Stump has badge 1020 and its links; the annotation counts equal the report's; a repeated transform and generate give an empty diff.
