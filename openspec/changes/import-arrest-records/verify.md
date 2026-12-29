# Verify: import-arrest-records

Checked on 2026-12-28 on the branch `owner-list-fixes`, with Node 26.13.1.
Every database check is a read-only query (`default_transaction_read_only`
on) of the shared local database. No `data` command, no reset and no
migration was run for this document, except in the section of task 4.2. Times
are UTC.

The sections of task 4.2, and what task 4.2 changed in the sections of tasks
7.2 and 7.4, were checked on 2026-12-28 on the branch
`drop-arrest-profile-tables`.

## Task 1.3: the beat map change reads `police_beat`

Read in the `policeconduct.org` repository, branch `personnel-section-order`:
`openspec/changes/map-arrests-by-beat/design.md` ("Aligned on 2026-12-27",
"Arrest values the pages read") and `tasks.md` of the same change. Both read
the beat boundaries from `police_beat`, joined to the `bucket` of the
`arrest_beat` rows of `site_arrest_breakdown` by `police_beat.id`, and cite the
owner's answers of 2026-12-27 and 2026-12-28. Neither reads
`breakdowns.arrest_beat_boundaries` for the new pages.

## Task 4.1c: the views against the profile tables

### On synthetic rows

`test/cli/database/site-arrest-views-match-profiles.integration.test.ts`, 51
cases, all pass. One set of synthetic workbook rows is read twice: as the
profile that `buildProfile` makes, and as `arrest`, `arrest_incident`,
`arrest_charge`, `arrest_offense` and `arrest_agency_personnel` rows under the
refreshed views. For the agency and for two officers it compares the 11
coverage numbers of `buildProfile`, the number of bookings with no resolved
officer, and the 15 tables of `breakdowns` that a view holds. One case fails
when `buildProfile` gains a table that is not compared.

The views were built before the test, so the test was not seen to fail first.
Each case fails when a view lacks the measure or counts it by another rule.

### On the loaded Irving data

`agency_arrest_profile` (1 row) and `arrest_profile` (331 rows) against
`site_arrest_coverage` (332 rows) and `site_arrest_breakdown` (118,048 rows),
joined by scope. Both sides have the same 332 scopes.

Coverage: each of these is equal in all 332 scopes.

| `coverage` key                 | `site_arrest_coverage` column   |
| ------------------------------ | ------------------------------- |
| `totalArrests`                 | `arrest_count`                  |
| `sourceArrestRows`             | `source_arrest_row_count`       |
| `chargeRows`                   | `charge_row_count`              |
| `distinctChargeRecords`        | `distinct_charge_record_count`  |
| `arrestsWithLinkedCharges`     | `arrest_with_charge_count`      |
| `arrestsWithoutLinkedCharges`  | `arrest_without_charge_count`   |
| `offenseRows`                  | `offense_row_count`             |
| `distinctOffenseRecords`       | `distinct_offense_record_count` |
| `arrestsWithLinkedOffenses`    | `arrest_with_offense_count`     |
| `firstMonth`, `lastMonth`      | `first_month`, `last_month`     |
| `arrestsWithNoResolvedOfficer` | `arrest_without_officer_count`  |
| `source`                       | `source_namespace`              |

`arrestsWithNoResolvedOfficer` is on the agency's profile only, and the column
is null on each officer's row. The agency has 41,211 bookings and the 331
officers' rows sum to 34,622, the number of `arresting` links. This is the
check that `link-arrests-by-badge` task 8.4 could not make on the view while it
had no rows.

Breakdowns: the number of (scope, bucket) pairs on both sides, and how many
have the same count.

| `breakdowns` table                                     | Dimension           | Count                          | Pairs  | Equal  |
| ------------------------------------------------------ | ------------------- | ------------------------------ | ------ | ------ |
| `by_year`                                              | `year`              | `arrest_count`                 | 1,586  | 1,586  |
| `by_month`                                             | `month`             | `arrest_count`                 | 10,118 | 10,118 |
| `by_iso_week`                                          | `iso_week`          | `arrest_count`                 | 21,075 | 21,075 |
| `by_day_of_week`                                       | `day_of_week`       | `arrest_count`                 | 1,846  | 1,846  |
| `by_source_district`                                   | `source_district`   | `arrest_count`                 | 4,042  | 4,042  |
| `arrests_by_level`                                     | `charge_level`      | `arrest_count`                 | 2,619  | 2,619  |
| `charge_rows_by_level`                                 | `charge_level`      | `charge_row_count`             | 2,619  | 2,619  |
| `distinct_charge_records_by_level`                     | `charge_level`      | `distinct_charge_record_count` | 2,619  | 2,619  |
| `arrests_by_offense`                                   | `charge_literal`    | `arrest_count`                 | 30,928 | 30,928 |
| `charge_rows_by_offense`                               | `charge_literal`    | `charge_row_count`             | 30,928 | 30,928 |
| `distinct_charge_records_by_offense`                   | `charge_literal`    | `distinct_charge_record_count` | 30,928 | 30,928 |
| `by_arrest_beat` (beat code, through `police_beat.id`) | `arrest_beat`       | `arrest_count`                 | 4,371  | 4,363  |
| `by_beat_status`                                       | `beat_status`       | `arrest_count`                 | 868    | 863    |
| `by_residential_tract`                                 | `residential_tract` | `arrest_count`                 | 19,301 | 19,292 |
| `by_hour`                                              | `hour`              | `arrest_count`                 | 0      | 0      |

The differences, each one a rule of design D4:

- **No "unknown" bucket.** The profiles count a booking with no value in the
  bucket "unknown": 332 scopes in `by_hour`, 330 in `by_source_district`, 316 in
  `by_arrest_beat` and 305 in `by_residential_tract`. The view has no such row
  (owner, 2026-12-26: "missing data is skipped and an annotation is added").
- **Hour.** `by_hour` holds only "unknown" in every scope: the source's
  `hourOf` reads a time written "13:45" and the workbook gives a time on the
  date `1899-12-30`. The view's `hour` rows come from `arrest.arrest_time`: 24
  buckets for the agency, 4,795 rows in all, and the agency's rows sum to
  41,211.
- **Bookings with several incident values.** 3 bookings have two arrest
  locations and 5 have two home addresses. The profiles count each once, under
  `conflicting_arrest_locations` or in "unknown". The view counts each once in
  each beat, beat status and tract its incidents have (owner, 2026-12-27: "Once
  in each beat"). That is every unequal pair of the three tables, the 3 pairs
  of `conflicting_arrest_locations` that only the profiles have, and the 2 pairs
  that only the view has (one beat and one tract, each on one officer's rows).
  Proof: the three tables were counted again from the rows with those 3 and 5
  bookings counted the profiles' way, and all 4,687, 871 and 19,606 pairs,
  "unknown" included, equal the profiles.
- **Tables with no row in the views.** `by_income_status` (the `income_band`
  dimension is in its place), `residential_income_by_tract` (the 2,755
  `census_tract_household_income` rows), `arrest_beat_boundaries` (the 26
  `police_beat` rows) and `cells` (a joint count is a `group by`).

Values of `coverage` that no view holds: `agency`, `provenance`, `audit`,
`dataQualityFindings`, `officersProfiled` and `unresolvedNameCount`. The
provenance stays in the acquisition's evidence (D1; `Task 8.1` below), and the
findings are annotations (D3). D4 lists no column for the others.

## Task 4.2: the profile tables are dropped

`supabase/migrations/20261228020000_drop_arrest_profile_tables.sql` deletes the
2 `meta.approved_edge` rows and the 2 `meta.catalog` rows of the two tables and
drops `arrest_profile` and `agency_arrest_profile`.

**What depended on the two tables**, read from the shared local database before
the migration:

| Looked in                                             | Found                                                                                                       |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pg_depend`                                           | only each table's own row type, toast table and `data_source_values` check                                  |
| foreign keys to either table                          | none                                                                                                        |
| views, materialized views (`pg_views`, `pg_matviews`) | none                                                                                                        |
| functions, `refresh_site_projections(date)` included  | none names either table                                                                                     |
| triggers that are not internal, policies              | none                                                                                                        |
| `meta.catalog`                                        | 2 rows, each `{"graph": "record"}`                                                                          |
| `meta.approved_edge`                                  | `agency_arrest_profile_agency_id_fkey` (distance 1), `arrest_profile_agency_personnel_id_fkey` (distance 2) |
| `data_annotation`, `legacy_data_annotation_evidence`  | no row with `subject_kind` `ArrestProfile` or `AgencyArrestProfile`                                         |
| `reached_record`                                      | 332 rows: 331 of `public.arrest_profile`, 1 of `public.agency_arrest_profile`                               |

The migration does not change `reached_record`:
`refresh_site_projections(as_of)` empties and fills it on every run, so the 332
rows stay until the website build's next refresh.

**The website reads neither table.** In the `policeconduct.org` repository,
`main` at 70cf08ee, `arrest_profile` is in two files under `src/` and
`scripts/`: `src/lib/data/annotation-contract.json`, which intake's
`scripts/publish-data-annotation-contract.ts` writes, and
`src/lib/data/EGM.md`, which describes that file. No query reads either table.

**Applied** to the shared local database with `npx supabase migration up`, with
no reset, on 2026-12-28. Before it, `pg_stat_activity` showed no active session
and no intake command, `supabase db` command or website build was running.

| Checked                                            | Before                             | After                              |
| -------------------------------------------------- | ---------------------------------- | ---------------------------------- |
| `arrest_profile` rows                              | 331                                | no table                           |
| `agency_arrest_profile` rows                       | 1                                  | no table                           |
| `site_arrest_coverage` rows                        | 332                                | 332                                |
| `site_arrest_breakdown` rows                       | 118,048                            | 118,048                            |
| md5 of every `site_arrest_coverage` row, in order  | `440d127231d64e0dee0b2a60a8e97cfe` | `440d127231d64e0dee0b2a60a8e97cfe` |
| md5 of every `site_arrest_breakdown` row, in order | `97e112b87aadd3491a9f8c1335459fbd` | `97e112b87aadd3491a9f8c1335459fbd` |
| `meta.check_graph()` edges not in `approved_edge`  | 0                                  | 0                                  |

**Removed with the tables**: the entity descriptors of `ArrestProfile` and
`AgencyArrestProfile` in `scripts/lib/entity-spec-generator.ts`; the generated
envelope kinds (`ArrestProfiles`, `AgencyArrestProfiles`, and the Create, Read
and Update kinds of both), regenerated with `npm run generate:envelope-types`;
their resolvers and annotation targets; the two names in the data request
generator's omitted kinds; and the two artifacts in the
`gov/irvingtx/arrests` transform, with the code that built only them.

**Kept**: `arrest.ts:buildProfile`. The transform calls it with every booking
to stop on a duplicate booking and to count the bookings, and the test of task
4.1c compares the views with it. `currentAgencyPersonnelId` of the data
context's officer links stays: the badge number is on that row.

**Tests.** `test/cli/database/meta-graph.integration.test.ts` expects the graph
without the two edges. It was changed together with the migration, so it was
not seen to fail first.
`test/cli/database/refresh-walk.integration.test.ts` shows that a record of an
agency carries the agency's `published` value with `agency_phone_numbers` rows
in place of `agency_arrest_profile` rows.
`test/sources/gov/irvingtx/arrests/transform.test.ts` expects no arrest profile
kind in the transform's artifacts. The tests of the dropped table and of its
envelope kind are deleted
(`test/cli/database/agency-arrest-profile.test.ts`,
`test/shared/io/agency-arrest-profile.test.ts`).

**Not changed.** Three accepted specs name the dropped tables or kinds, and
this change has no delta for them:
`openspec/specs/publish-from-selected-agencies/spec.md` (scenario "Arrest
profile of a reached agency"), `openspec/specs/business-key-identities/spec.md`
(scenario "A new entity is resolved again after reset") and
`openspec/specs/data-request-document/spec.md` (two scenarios).

**Website follow-up** (`policeconduct.org` change `map-arrests-by-beat`, task
3.12). From this repository, `npx tsx
scripts/publish-data-annotation-contract.ts
<policeconduct.org>/src/lib/data/annotation-contract.json`, then that
repository's formatter. `records` goes from 29 entries to 36: `ArrestProfile`
and `AgencyArrestProfile` leave, and `AgencyAlternateName`, `PoliceBeat`,
`Arrest`, `ArrestAgencyPersonnel`, `ArrestCharge`, `ArrestIncident`,
`ArrestOffense`, `CensusTractHouseholdIncome` and `HouseholdIncomeBand` enter.
`annotation`, `annotationRecord` and `sourceValues` do not change.

## Task 7.1: OpenSpec validation

| Command                                                | Exit | Result                        |
| ------------------------------------------------------ | ---- | ----------------------------- |
| `npx openspec validate import-arrest-records`          | 0    | valid                         |
| `npx openspec validate import-arrest-records --strict` | 0    | valid                         |
| `npm run openspec:validate`                            | 0    | 78 passed, 0 failed, 78 items |

## Task 7.2: migrations applied forward, data loaded through `data up`

What is applied:

- `npx supabase migration list`: each of the 87 migrations in
  `supabase/migrations/` has the same version on the local stack, the last
  `20261228020000`, the migration of task 4.2. None is pending. The 13
  migrations of this change, from `20261225000000` to `20261228020000`, are
  among them.
- `data_mutation_applied` has 24 rows, in one line from 000001 to 000024. The
  workspace's `data/mutations/` has 24 entries, the last 000024. Entries 000020
  to 000024 were applied between 2026-12-28 04:12 and 22:04: 000020, 000022,
  000023 and 000024 are of `gov/irvingtx/arrests`, and 000021 is the six
  `HouseholdIncomeBandCreate` of `org/policeconduct/manual`.
- No rebuild was in progress: `pg_stat_activity` showed 11 other sessions, none
  active, and no intake command, `supabase db` command or website build was
  running.

| Rows                            | Count   |
| ------------------------------- | ------- |
| `arrest`                        | 41,211  |
| `arrest_incident`               | 41,757  |
| `arrest_charge`                 | 179,913 |
| `arrest_offense`                | 61,792  |
| `arrest_agency_personnel`       | 93,817  |
| role `arresting`                | 34,622  |
| role `assisting`                | 9,241   |
| role `transporting`             | 20,050  |
| role `booking`                  | 29,904  |
| `police_beat`                   | 26      |
| `census_tract_household_income` | 2,755   |
| `household_income_band`         | 6       |
| `site_arrest_coverage`          | 332     |
| `site_arrest_breakdown`         | 118,048 |

## Task 7.3: integrity

| Assertion                                                          | Rows checked | Failing |
| ------------------------------------------------------------------ | ------------ | ------- |
| `arrest.agency_id` is an `agency` row                              | 41,211       | 0       |
| `arrest_incident.arrest_id` is an `arrest` row                     | 41,757       | 0       |
| `arrest_incident.police_beat_id`, when set, is a `police_beat` row | 29,094       | 0       |
| `arrest_agency_personnel.arrest_id` is an `arrest` row             | 93,817       | 0       |
| `arrest_agency_personnel.agency_personnel_id` is an assignment row | 93,817       | 0       |
| `arrest_charge.arrest_id` is an `arrest` row                       | 179,913      | 0       |
| `arrest_offense.arrest_id` is an `arrest` row                      | 61,792       | 0       |
| The link's assignment is at the arrest's agency                    | 93,817       | 0       |
| A source field has a column                                        | 24           | 0       |

12,663 `arrest_incident` rows have no `police_beat_id`. No foreign key of an
arrest table is unvalidated.

**Every source field has a column.** The 24 header names of design D1
("Workbook headers") against `information_schema.columns`:

| Sheet         | Field                   | Column                                  |
| ------------- | ----------------------- | --------------------------------------- |
| `Arrest Data` | `Report_No`             | `arrest.report_no`                      |
| `Arrest Data` | `Arrest_Date`           | `arrest.arrest_date`                    |
| `Arrest Data` | `Arrest_Time`           | `arrest.arrest_time`                    |
| `Arrest Data` | `Arr_Officer_Badge`     | `arrest.arr_officer_badge`              |
| `Arrest Data` | `Arrest_Officer_Name`   | `arrest.arrest_officer_name`            |
| `Arrest Data` | `Booking_No`            | `arrest.booking_number`                 |
| `Arrest Data` | `Booking_Name`          | `arrest.arrestee_name`                  |
| `Arrest Data` | `Booking_Address`       | `arrest_incident.arrestee_home_address` |
| `Arrest Data` | `incident number`       | `arrest_incident.incident_number`       |
| `Arrest Data` | `booking date`          | `arrest.booking_date`                   |
| `Arrest Data` | `booking time`          | `arrest.booking_time`                   |
| `Arrest Data` | `arrest location`       | `arrest_incident.arrest_location`       |
| `Arrest Data` | `District`              | `arrest.source_district`                |
| `Arrest Data` | `assisting officers`    | `arrest.assisting_officers`             |
| `Arrest Data` | `transporting officers` | `arrest.transporting_officers`          |
| `Arrest Data` | `booking officer`       | `arrest.booking_officer`                |
| `Charges`     | `Booking_No`            | `arrest_charge.arrest_id`               |
| `Charges`     | `Charge`                | `arrest_charge.charge_code`             |
| `Charges`     | `Charge_Literal`        | `arrest_charge.charge_literal`          |
| `Charges`     | `Level`                 | `arrest_charge.charge_level`            |
| `Offenses`    | `Booking_No`            | `arrest_offense.arrest_id`              |
| `Offenses`    | `Offenses`              | `arrest_offense.source_offenses`        |
| `Offenses`    | `Offense`               | `arrest_offense.offense_code`           |
| `Offenses`    | `Description`           | `arrest_offense.description`            |

**A repeated generate gives an empty diff.** Not run again for this document.
The record is the workspace's last command: `data generate
gov/irvingtx/arrests`, started 2026-12-28 22:04:57, after entry 000024 was
applied at 22:04:15. Its log ends with `"databaseMutations":0` and
`"recordsByEntityType":{}`, and it appended no entry: 000024 is the last entry
of the chain and of `data_mutation_applied`. The generate before it, of
2026-12-28 20:38, after entry 000023, gave the same. `link-arrests-by-badge`
task 8.4 records the same for the import itself, entry 000020.

## Task 7.4: `npm run validate`

Run with `caffeinate -dims npm run validate` on the working tree that holds
the test of task 4.1c and these documents, before this section was written.
Exit 0. The pre-commit hook runs the same command on each commit.

| Stage               | Result                                                             |
| ------------------- | ------------------------------------------------------------------ |
| `format:check`      | All matched files use Prettier code style                          |
| `lint`, `typecheck` | no error                                                           |
| `test:vitest`       | 271 files passed of 271; 4,181 tests passed of 4,181; none skipped |
| `build`             | no error                                                           |
| `openspec:validate` | 78 passed, 0 failed, 78 items                                      |

The log has no warning.

Run again after task 4.2, with `caffeinate -dims npm run validate` on the
branch `drop-arrest-profile-tables`. Exit 0.

| Stage               | Result                                                             |
| ------------------- | ------------------------------------------------------------------ |
| `format:check`      | All matched files use Prettier code style                          |
| `lint`, `typecheck` | no error                                                           |
| `test:vitest`       | 269 files passed of 269; 4,160 tests passed of 4,160; none skipped |
| `build`             | no error                                                           |
| `openspec:validate` | 78 passed, 0 failed, 78 items                                      |

The log has no warning. Two test files and 21 tests fewer than the first run:
the tests of the dropped table, of its envelope kind, of the two kinds'
business-key identities and of the profiles the transform no longer produces.

## Task 8.1: an acquisition holds only evidence

Written on 2026-12-29 on the branch `irving-replay-old-acquisition`. No `data`
command, no reset and no migration was run for this section, and nothing was
written to the dev workspace or the shared local database. The real files
were read, and copied to a scratch folder for the runs.

### The regression

`data reset --no-acquire` runs transform, generate and `data up` for every
completed acquisition of a source, oldest first. The dev workspace holds two
completed acquisitions of `gov/irvingtx/arrests`, of 2026-10-26 and of
2026-12-28. The reset of 2026-12-29 stopped at `data transform
gov/irvingtx/arrests` on the one of 2026-10-26, with a `ZodError`
(`Unrecognized key: officerNames`, `incidents` expected an array,
`enrichment.homePoint` expected an object).

The cause: until this task, acquire computed the normalized bookings and wrote
them into the acquisition as `arrests-normalized.jsonl`, and the transform read
that file. PR #107 (commit `4f9ae605`, 2026-12-28) changed the form of a
normalized booking: it replaced `officerNames` with `officers`, and added
`fieldValues`, `incidents`, `enrichment.arrestGeocode` and
`enrichment.homePoint`. The file in the acquisition of 2026-10-26 kept the
older form, and the transform rejected it.

The acquisition of 2026-12-28 is no new data from the Irving Police
Department. It is the same workbook and the same geographic evidence, acquired
again so that the new code wrote the file in the new form. The two
acquisitions' `evidence/` folders hold the same 64 files with the same SHA-256
each: `arrests.xlsx` and 63 files in `geography/`. Neither holds an
`arrest-officer-tcole-ids.csv`, and no officer of either has a TCOLE ID from a
file.

### The owner's rulings (2026-12-29)

- On removing the acquisition of 2026-10-26: "removing the acquisirion is not
  an option".
- "dec is not a real acquire, you just invented a new format".
- On building `arrests-normalized.jsonl` again inside the older acquisition:
  "this seems like another hack - it should not be needed".
- "yes, remove the duplicate december folder". This task does not remove it:
  no command moves an acquisition out of `command/` or sets the acquire
  pointer's `latest` to an older acquisition (ADR 0045: a person moves a
  command folder to `backup/command/` by hand).

### The fix

An acquisition holds only what was acquired. `acquire.ts:acquire` verifies the
evidence and copies it, and writes no other file. `transform.ts:transform`
computes the normalized bookings from the acquisition's `evidence/` folder on
every run, with `evidence.ts:readEvidence`, the code acquire ran before (moved,
not copied). It reads no other file of the acquisition, so the
`arrests-normalized.jsonl` and `analytics-provenance.json` of an older
acquisition are never read, and no code tells an older form from the current
one. The acquisition of 2026-10-26 is not changed.

No record of a completed acquisition names or hashes its files: the completion
record is the empty file `acquire-complete`
(`src/cli/acquire/acquisition-completion.ts`). The transform's own record
(`src/cli/state/transform-completion.ts`) hashes every file of the acquisition
it read, at that transform, and compares it with the same folder later; the
two unread files are part of that hash and do not change.

### Tests that failed first

Run against the source of `main` (`1bf29ac7`), in
`test/sources/gov/irvingtx/arrests/transform.test.ts`, "the acquisition's
evidence":

- "computes the bookings from the evidence of an acquisition that holds
  nothing else": failed on the row accounting, which named the two files.
- "never reads a normalized bookings file or a provenance file that an older
  acquisition holds": failed with `gov/irvingtx/arrests: no acquired
arrests-normalized.jsonl (run acquire first).`
- "stops on an acquisition with no evidence, and on evidence that does not
  verify": failed with `Missing analytics-provenance.json (run acquire
first).`

All three pass with the fix.

### On the real data, in a scratch copy

The `output` folders of both acquisitions were copied to a scratch folder. The
shared database was not read: the data context was a stand-in, the same for
both runs, that resolves the agency and links no officer.

| Check                                                                        | Result                    |
| ---------------------------------------------------------------------------- | ------------------------- |
| Bookings `readEvidence` computes from the evidence of 2026-10-26             | 41,211                    |
| SHA-256 of those bookings, written one JSON line each                        | `6985c39daf9af3c6…`       |
| SHA-256 of `arrests-normalized.jsonl` of 2026-12-28                          | `6985c39daf9af3c6…`, same |
| SHA-256 of the provenance, beat boundaries and audit, written as acquire did | `5e8801026a5491c4…`       |
| SHA-256 of `analytics-provenance.json` of 2026-12-28                         | `5e8801026a5491c4…`, same |
| Time of `readEvidence`                                                       | 53.0 s                    |
| Time of the whole transform, with the stand-in data context                  | 83.6 s                    |

The records of `transform.ts:transform` on the copy of 2026-10-26, and of
`transform.ts:transformBookings` on the bookings and provenance the transform
read from the two files of 2026-12-28 before this task, are equal as JSON,
kind by kind:

| Kind                          | Records |
| ----------------------------- | ------- |
| `Agencies`                    | 1       |
| `AgencyPersonnel`             | 0       |
| `PoliceBeats`                 | 26      |
| `Arrests`                     | 41,211  |
| `ArrestAgencyPersonnel`       | 0       |
| `ArrestCharges`               | 179,913 |
| `ArrestIncidents`             | 41,757  |
| `ArrestOffenses`              | 61,792  |
| `CensusTractHouseholdIncomes` | 2,755   |

`AgencyPersonnel` and `ArrestAgencyPersonnel` are 0 because the stand-in links
no officer. With the real data context the links come from the saved matches
and the database, which are the same for both acquisitions.

### While both acquisitions stay in `command/`

A reset replays both. They hold the same evidence, so both transforms return
the same records. The first replay's `data up` loads them. The second replay's
`data generate` compares the same records with the loaded rows and appends no
entry (`src/cli/data/chain.ts:generateEntry` returns `mutationCount: 0`; the
command prints `empty diff, nothing appended` and exits 0), and its `data up`
applies nothing. No arrest is loaded twice: a record's ID comes from the
source-name mapping of its `Booking_No`. Task 7.3 above records the same on the
loaded data: a repeated generate gave `"databaseMutations":0`. The second
replay costs one more transform and generate.

### `npm run validate`

Run with `caffeinate -dims npm run validate` on the working tree of this task,
before the commit. Exit 0: `format:check` clean; `lint` and `typecheck` with no
error; `test:vitest` 269 files passed of 269, 4,163 tests passed of 4,163, none
skipped; `build` with no error; `openspec:validate` 78 passed, 0 failed. The
log has no warning. The pre-commit hook runs the same command on the commit.
