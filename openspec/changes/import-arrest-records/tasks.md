## 1. Approval and records

- [x] 1.1 Get owner answers to the open questions in `design.md` and record them there.
- [x] 1.2 Write an ADR, status Proposed, that supersedes ADR 0032: arrest records are imported as rows with every source field; aggregates are views; the website build reads only the counts and breakdowns.
- [ ] 1.3 Tell the owner of `map-arrests-by-beat` that beat polygons move to `police_beat`; update that change's tasks only with its owner's approval.

## 2. Officer identity

- [x] 2.1 Write the migration for `agency_personnel.employee_number` with a unique index on `(agency_id, employee_number)`; regenerate envelope types. `agency_personnel.badge_number` already exists and needs no migration.

## 3. Arrest tables

- [x] 3.1 Write the migration for `arrest`, `arrest_agency_personnel`, `arrest_charge`, `arrest_offense`, `police_beat`, `census_tract_household_income` and `household_income_band`; regenerate envelope types.
- [x] 3.2 In the migration of task 3.1, give each table it adds its `meta.catalog` role (`publish-from-selected-agencies`).
- [x] 3.3 List the workbook's header names (names only) and add one `arrest` column for each source field D1 does not already name. `incident number` is `arrest_incident.incident_number` (task 3.8).
- [x] 3.4 Change `sources/gov/irvingtx/arrests/` to produce the new kinds with every source field, including arrestee name, home address, home ZIP, home coordinates, booking number and arrest location, storing redacted fields as released, with tests for each spec scenario. The source emits one `ArrestIncidents` record for each `Arrest Data` row (task 3.8), so the Irving workbook is transformed. Acquire keeps every `Arrest Data` row's incident number, home address and arrest location with what is placed from them, so a new `data acquire gov/irvingtx/arrests` is needed first. The source still produces `ArrestProfiles` and `AgencyArrestProfiles` until task 4.2.
- [x] 3.5 Add the four arrest annotation codes and their messages; produce the findings in the source, with tests: each once for each agency with a count, as D3 states. Built: `arrest_without_beat`, `arrest_officer_not_identified`, `arrest_officer_not_matched` and `arrest_without_charge_records`, each once on the agency with its count (D3, "How the findings are reported").
- [x] 3.8 Write the migration for `arrest_incident` (owner, 2026-12-26: "Keep them with each incident"; answered question 9): one row for each `Arrest Data` row of a booking with its incident number, home address, arrest location and what is placed from them; drop `arrest.incident_numbers` and the `arrest` columns `arrest_incident` now holds; give the table its `meta.catalog` role and approve the graph; regenerate envelope types (`supabase/migrations/20261226000000_arrest_incident.sql`).
- [x] 3.6 Add `HouseholdIncomeBand` to the manual source handled kinds and add the band records. The kind is in `HANDLED_RECORD_KINDS` with its test (`test/sources/org/policeconduct/manual/manual.test.ts`). The six records of D1 were added to the dev workspace on 2026-12-27 with `data acquire org/policeconduct/manual` (`MANUAL_KIND`, `MANUAL_RECORD`), then transform, generate (six `HouseholdIncomeBandCreate`, nothing else) and `data up`; the Irving agency's `income_band` rows of the `site_arrest_breakdown` query sum to 29,159 for 29,158 bookings whose tract has an income estimate (booking 2602012 is in two bands), and none is in no band.
- [x] 3.7 Before the first import, report expected counts: bookings, charge rows, offense rows, resolved officer links, and annotations per code. The shared database is not reset for this change: the migrations are applied forward and the import runs through `data up`. Done 2026-12-27: the practice run reported the counts before the import and the import equalled them (`link-arrests-by-badge` tasks 7.2, 7.3, 8.1 and 8.4): 41,211 bookings; 179,913 charge rows; 61,792 offense rows; 93,817 officer links (34,622 arresting, 9,241 assisting, 20,050 transporting, 29,904 booking); annotations: arresting officer not matched 6,589, assisting 1,186, transporting 3,093, booking 11,307, without beat 12,464, without charge records 9,447.

## 4. Views and removal

- [ ] 4.1 Write the migration for the materialized views `site_arrest_coverage` and `site_arrest_breakdown` (ADR 0050; design D4): reached records only, created `with no data`, each with a unique index on its key, refreshed by `public.refresh_site_projections(as_of)`, with SQL tests that compare each measure with the current `arrest_profile` and `agency_arrest_profile` values on a copy of the current data.
  - [x] 4.1a `site_arrest_coverage` and its refresh, with tests on synthetic rows (`supabase/migrations/20261225100000_site_arrest_coverage.sql`, `test/cli/database/site-arrest-coverage.integration.test.ts`). None of its measures depends on an open question.
  - [x] 4.1b `site_arrest_breakdown` and its refresh, with tests on synthetic rows (`supabase/migrations/20261227010000_site_arrest_breakdown.sql`, `test/cli/database/site-arrest-breakdown.integration.test.ts`): a booking counts once in each value its incidents have and once in the scope's total (owner, 2026-12-27: "Once in each beat"), and a booking with no value is in no row (owner, 2026-12-26). Applied to the shared local database with no reset on 2026-12-27. The rows the website changes ask for beyond D4 are not built (open question 3).
  - [ ] 4.1c Compare each measure with the current `arrest_profile` and `agency_arrest_profile` values on a copy of the current data. Not done: no `arrest` rows exist until the owner runs the first import of the Irving workbook.
- [ ] 4.2 Write the migration that drops `arrest_profile` and `agency_arrest_profile`; remove their entity descriptors and envelope kinds.

## 5. Employee and badge number requests

- [ ] 5.1 Send the Irving PD Public Information Act request for the sworn employee roster with employee numbers and badge numbers, using the draft [`docs/requests/irving-pd-employee-roster-2026-11-22-v1.txt`](../../../docs/requests/irving-pd-employee-roster-2026-11-22-v1.txt), after the owner fills in the requester fields and approves sending it; record the send date and request number. The request also asks about every case of the list for Irving PD in `arrest-badge-report.json` (`link-arrests-by-badge` design decision 8).
- [ ] 5.2 When Irving responds, import the roster as a source (or as manual records if the response is not machine-readable) that maps each entry to an existing Irving `agency_personnel` row through the name resolver and fills `employee_number` and the current `badge_number` (no badge history is stored), failing on duplicate employee numbers and unmatched names, with tests.
- [ ] 5.3 For each other agency whose arrest data names officers only by internal number, draft the same request under `docs/requests/`, send it after owner approval, and import the response as in 5.2.

## 6. Richer CSV

- [ ] 6.1 Record the headers (names only), the row unit and whether rows carry `Booking_No` for `Police_Arrests_20250718.csv`, without committing any value.
- [ ] 6.2 If rows carry `Booking_No`, import every CSV field (race, sex, age, home ZIP, beat and any other column) into `arrest` and resolve officers by employee number once task 5.2 is done; otherwise stop and report the options.

## 7. Validation

- [ ] 7.1 Run `npx openspec validate import-arrest-records` and `npm run openspec:validate`.
- [ ] 7.2 Apply every migration of this change to the shared local database with `npx supabase migration up` and load its data through `data up`, with no rebuild in progress. The shared database is not reset for this change. Applied forward by 2026-12-27: every migration through `supabase/migrations/20261227010000_site_arrest_breakdown.sql`, and the first Irving import (`link-arrests-by-badge` task 8.1). Left: the migration of task 4.2.
- [ ] 7.3 Assert integrity: every `arrest.agency_id`, `arrest_incident.arrest_id` and `police_beat_id`, `arrest_agency_personnel.arrest_id` and `agency_personnel_id`, `arrest_charge.arrest_id` and `arrest_offense.arrest_id` resolves; every `arrest_agency_personnel` row's assignment is at the arrest's agency; every source field has a column; a repeated generate gives an empty diff.
- [ ] 7.4 Run `npm run validate`.
