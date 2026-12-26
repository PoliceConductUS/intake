## 1. Approval and records

- [ ] 1.1 Get the owner's answers to open questions 1 to 6 of `design.md`, one card for each with its example. Record each answer in `design.md` with its date, and change the spec and these tasks where an answer is not the option marked Recommended.
- [ ] 1.2 Rewrite `import-arrest-records` to match: design D2 (officer links by badge, not by name), the requirement "Resolved officers are recorded links", and the counting rule of "Arrests without an identified officer are annotated".
- [ ] 1.3 In `shared-officer-matching`, remove the Irving row of decision 19 and its spec scenario "Irving arrests", and mark the "Later" item "Irving: arrest records that identify the officer" as done by this change.
- [ ] 1.4 Add the badge link to ADR 0051 and the new data context method to ADR 0023.

## 2. Counts for the owner before any import

- [ ] 2.1 After tasks 3 to 5, run `data transform gov/irvingtx/arrests` with `INTAKE_WORKSPACE` set to a throwaway copy of the workspace. Report from `arrest-badge-report.json`: badges with an officer, badges with none, rows of each, officers with more than one badge, and rows whose badge and name differ. Compare with the counts under Measured in `design.md` and explain every difference.
- [ ] 2.2 Compare the links of that run with today's links (330 officers, 34,622 linked arrests): for each officer, arrests today and arrests by badge; every officer who gains or loses arrests; the arrests of "ARTURO TORRES" and "ARTURO L TORRES". Show the owner the list. Do not import before the owner has read it.

## 3. Acquire: the badge list

- [ ] 3.1 Test: `arrest.ts:normalizeWorkbook` keeps the badge of a booking (`clean()` of `Arr_Officer_Badge`); `parseNormalizedArrest` rejects a normalized booking without it. Then build it.
- [ ] 3.2 Test: acquire writes `arrest-officer-badges.json` with one entry for each badge, each name as written and its row count; a badge with two names; a badge with a letter; nothing from the assisting, transporting and booking columns. Then build it.
- [ ] 3.3 Update the source README: the new file, the changed normalized booking, and that a new acquire is needed.

## 4. Shared code: the first match of a source ID

- [ ] 4.1 Test the exact-name comparison in `src/shared/names/`: same first and last name; capitals, accents and punctuation; spaces and hyphens in a last name; a suffix; no short name ("MATHEW" and Matthew), no initial; a name with no comma. Then build it.
- [ ] 4.2 Test the middle-name rule (open question 2): "TORRES,ARTURO L" and "TORRES,ARTURO" against Arturo Torres and Arturo L Torres; two officers with no middle name; a middle initial that fits nobody. Then build it.
- [ ] 4.3 Test the officer of a badge (open question 3): one name; a stray row of another officer; the only roster name on one row of 281; names of one officer on exactly half of the rows; no name fits. Then build it.
- [ ] 4.4 Test `resolvePersonnelBySourceId` in `src/cli/transform/personnel-resolver.ts`, against a test database:
  - a mapped source ID is returned with no name read, also when another officer now fits better;
  - a mapped row at another agency stops, naming the source ID;
  - a new match writes the mapping and returns the row's source ID as `sourceIdFor` gives it; an officer who already has a source ID in the namespace keeps it;
  - no officer writes nothing, and a later run with the officer added maps it;
  - only officers of the agency given are compared;
  - a person with two rows at the agency gets the row that started last (`shared-officer-matching` decision 16).
    Then build it, and add it to `TransformDataContext` in `source-transform.ts`.
- [ ] 4.5 Add to `test/architecture.test.ts`: `sources/gov/irvingtx/arrests/` does not call `resolvePersonnel` and compares no names.

## 5. Transform: link by badge

- [ ] 5.1 Test: a booking whose badge has an officer gives one `ArrestAgencyPersonnel` record with `source_officer_name` as written; a booking whose badge has none gives no record, also when its name is a roster name; two badges of one officer; a saved name match in the call cache is not read. Then change `transform.ts` and `records.ts`, and remove the call to `resolvePersonnel`.
- [ ] 5.2 Test: `ArrestProfiles` are built from the badge links.
- [ ] 5.3 Test the findings: `arrest_officer_not_matched` counts bookings whose badge has no officer; `arrest_badge_without_officer` counts badge numbers; `arrest_badge_and_name_differ` counts bookings whose badge has an officer and whose name is another officer; a count of zero gives no finding; each message as `design.md` decision 7 has it. Then build them.
- [ ] 5.4 Test: `arrest-badge-report.json` has every badge with its names, rows and result, the officers with more than one badge, and the badge and name pairs that differ; it holds no canonical ID. Then build it and log its totals.
- [ ] 5.5 Update the source README: the interface, the invariants and the side effects.

## 6. The owner's cache command

- [ ] 6.1 Test `cache alias --existing-namespace` (open question 6): it maps a new source ID in one namespace to the row that a source ID of another namespace names; it fails when that source ID is not mapped; it fails when the new source ID is mapped to another row and names both; it leaves the row's existing source ID in the namespace as the one `sourceIdFor` returns; it records the evidence and the command. Then build it.
- [ ] 6.2 Update `README.md` (the cache section) with the command and the Irving example of `design.md` decision 5.

## 7. Validation

- [ ] 7.1 Run `npx openspec validate link-arrests-by-badge --strict` and `npm run openspec:validate`.
- [ ] 7.2 Run `npx vitest run test/sources/gov/irvingtx/arrests` and the tests of tasks 4 and 6.
- [ ] 7.3 Run `npm run validate`.
- [ ] 7.4 No migration is in this change, so no Supabase reset is needed for it. If open question 1 is answered with a column or a table, add the migration, `npm run supabase:reset`, and regenerate the envelope types.

## 8. The owner's data commands

The owner runs these, in this order, on a database with no other rebuild in progress.

- [ ] 8.1 `npm run cli -- data acquire gov/irvingtx/arrests`. Confirm the acquire is complete before the transform.
- [ ] 8.2 Tasks 2.1 and 2.2 on a throwaway copy of the workspace. The owner reads the report and the comparison.
- [ ] 8.3 `npm run cli -- data transform gov/irvingtx/arrests` on the workspace. This writes the first badge mappings.
- [ ] 8.4 For each badge the owner wants to add, the cache command of task 6.1, such as badge 1020 for Kenneth D Stump. Then the transform again.
- [ ] 8.5 `npm run cli -- data generate gov/irvingtx/arrests`. Inspect the changes. Then `npm run cli -- data up`.
- [ ] 8.6 Assert integrity: every `arrest_agency_personnel.agency_personnel_id` resolves and is a row of the arrest's agency; the number of `arrest_agency_personnel` rows equals the number of bookings whose badge has an officer; Arturo Torres and Arturo L Torres each have only the arrests of their own badge; the three annotation counts equal the report's; a repeated transform and generate give an empty diff.
