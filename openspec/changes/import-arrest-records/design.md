## Context

The source `gov/irvingtx/arrests` reads private inputs under `$INTAKE_WORKSPACE/gov/irvingtx/arrests/source/`:

- `arrests.xlsx`, sheets `Arrest Data` (16 columns, listed under D1 "Workbook headers"), `Charges` (`Booking_No`, `Charge`, `Charge_Literal`, `Level`) and `Offenses` (`Booking_No`, `Offenses`, `Offense`, `Description`);
- geographic evidence: the arrest-location audit (arrest location, latitude, longitude, geocode method and quality), the official beat polygons, residential Census geocodes (home coordinates and tract) and ACS 2024 B19013 income responses.

Today `acquire` normalizes each booking (`NormalizedArrest` in `arrest.ts`: booking number, source row count, officer names, date parts, source district, beat and income enrichment, charges, offenses) and drops the booking name and address. `transform` resolves officer names to Irving `agency_personnel` rows and writes `ArrestProfiles` and `AgencyArrestProfiles`.

ADR 0032 also describes a second file, `Police_Arrests_20250718.csv` (about 116,000 rows), with arrestee race, sex, age, home ZIP and beat, which names officers only by an internal employee number. The roster has no key for that number. Its exact headers, its row unit (booking or charge) and whether it shares `Booking_No` with the workbook are not recorded in the repository.

### Arrest records are public

Owner decision, 2026-11-22: "arrests - import everything". Arrest records that an agency releases under the Texas Public Information Act (Texas Government Code, Chapter 552) are public by law. They hold the facts a newspaper prints when it reports an arrest: the arrestee's name, address and age, the charges, the booking number, and the time and place of the arrest. Intake does not withhold, drop or hash fields of a public release.

The source module is responsible for never ingesting data the agency did not release publicly. If an agency redacts a field, the redacted value stays redacted: the source stores what the release shows (an empty value or the agency's redaction marker) and never fills it from another file, a guess or a join. What is public can vary by source; each source records what its agency released.

The intake database is not on the internet. The website build reads only the counts and breakdowns the site already shows (D7), so importing every field exposes nothing new. The owner may publish complete arrest records later; that is a new OpenSpec change.

Source files and record values are not committed to the repository, as today. Tests use synthetic values.

## Goals / Non-Goals

**Goals:**

- Store every booking, charge row and offense row with every field the source supplies.
- Link each booking to its agency, and to each resolved arresting officer's `agency_personnel` row.
- Replace the two aggregate tables with views over the rows.
- Record every arrest with no resolved officer as an annotation.
- Store officer employee numbers and current badge numbers so the richer CSV and other agencies' arrest data can name officers.
- Keep the website build to the arrest counts and breakdowns it already shows.

**Non-Goals:**

- Publishing arrest-record fields on the website. That needs a new OpenSpec change.
- How records with a known agency and unknown officer appear on pages. That is the change `unknown-officer-records`.
- Population arrest rates. They need separate population data.
- Other agencies' arrest data. The tables are agency-agnostic, but only Irving is imported.
- Standardized charge names and statute links. Later work (owner, 2026-12-28: "standardization will happen later"; answered question 15). This change builds nothing for them: `site_arrest_breakdown` counts by the charge text as the source wrote it.

## Decisions

### D1. Tables

`arrest` (one row per distinct `Booking_No`):

| Column                                          | Notes                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------- |
| `id`                                            | cuid2 from the source-name mapping; source ID is `Booking_No`       |
| `agency_id`                                     | `not null`, the arresting agency                                    |
| `booking_number`                                | the source `Booking_No`                                             |
| `arrestee_name`                                 | the booking name as the source wrote it                             |
| `arrestee_home_zip`                             | the home ZIP, from the source or the richer CSV                     |
| `arrestee_race`, `arrestee_sex`, `arrestee_age` | as reported in the richer CSV, once it is linked (task 6)           |
| `arrest_date`                                   | `date not null`                                                     |
| `arrest_time`                                   | `time null`                                                         |
| `source_district`                               | the source `District` code, uninterpreted                           |
| `source_row_count`                              | number of `Arrest Data` rows for the booking                        |
| one column for each other source field          | named for the field; "Workbook headers" below lists them (task 3.3) |
| `data_source_values`                            | provenance, as on every table                                       |

**Workbook headers** (task 3.3, names only, read from the acquired workbook on 2026-12-25). The `Arrest Data` sheet has 16 columns: `Report_No`, `Arrest_Date`, `Arrest_Time`, `Arr_Officer_Badge`, `Arrest_Officer_Name`, `Booking_No`, `Booking_Name`, `Booking_Address`, `incident number`, `booking date`, `booking time`, `arrest location`, `District`, `assisting officers`, `transporting officers`, `booking officer`. `Charges` has `Booking_No`, `Charge`, `Charge_Literal`, `Level`. `Offenses` has `Booking_No`, `Offenses`, `Offense`, `Description`.

The columns D1 does not name above, each named for its field:

| Source field            | `arrest` column         | Type   |
| ----------------------- | ----------------------- | ------ |
| `Report_No`             | `report_no`             | `text` |
| `Arr_Officer_Badge`     | `arr_officer_badge`     | `text` |
| `Arrest_Officer_Name`   | `arrest_officer_name`   | `text` |
| `booking date`          | `booking_date`          | `date` |
| `booking time`          | `booking_time`          | `time` |
| `assisting officers`    | `assisting_officers`    | `text` |
| `transporting officers` | `transporting_officers` | `text` |
| `booking officer`       | `booking_officer`       | `text` |

`incident number`, `Booking_Address` and `arrest location` have no column on `arrest`: they are on `arrest_incident`, below. `arr_officer_badge` is the value on the arrest record. `agency_personnel.badge_number` is set as D2 says.

`arrest_incident` is the table that holds one row for each `Arrest Data` row of a booking, under the booking's `arrest` row (answered questions 7 and 9; owner, 2026-12-26: "Keep them with each incident"). Each row holds that source row's incident number, home address and arrest location together, and what intake places from that address and that location. Nothing of the source is dropped, and each incident is placed at its own location. These fields are stored only here; `arrest` has no copy.

| Column                                              | Notes                                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `id`                                                | cuid2 from the source-name mapping                                                    |
| `arrest_id`                                         | `not null`, the booking's `arrest` row                                                |
| `source_ordinal`                                    | position among the booking's `Arrest Data` rows in source order; unique in the arrest |
| `incident_number`                                   | `incident number` as the source wrote it                                              |
| `arrestee_home_address`                             | `Booking_Address` as the source wrote it                                              |
| `arrestee_home_latitude`, `arrestee_home_longitude` | the residential Census geocode of that address                                        |
| `residential_tract_geoid`                           | Census tract from that residential geocode                                            |
| `arrest_location`                                   | `arrest location` as the source wrote it                                              |
| `arrest_latitude`, `arrest_longitude`               | the point of that arrest location                                                     |
| `arrest_geocode_method`, `arrest_geocode_quality`   | as the audit records them                                                             |
| `police_beat_id`                                    | `null` or the beat from that arrest location and the official polygons                |
| `beat_status`                                       | the existing beat status of that arrest location                                      |
| `income_status`                                     | the existing income status of that home address                                       |
| `data_source_values`                                | provenance, as on every table                                                         |

A blank cell and the text `NULL` are null, as `clean()` in `sources/gov/irvingtx/arrests/arrest.ts` already reads every Irving cell. A row with no incident number, no home address or no arrest location is still a row. `arrest_incident` replaces `arrest.incident_numbers` and the `arrest` columns of the same names; the migration `20261226000000_arrest_incident.sql` drops them.

`arrest_agency_personnel`: `id`, `arrest_id`, `agency_personnel_id` (`not null`), `role` (`arresting`, `assisting`, `transporting` or `booking`), `source_officer_name` (the name as the source wrote it; null when the source gives none, as for a booking officer). One row is one officer in one role on one arrest, unique by `(arrest_id, agency_personnel_id, role)` (`link-arrests-by-badge` decision 4).

`arrest_charge`: `id`, `arrest_id`, `charge_code` (`Charge`), `charge_literal` (`Charge_Literal`, exact text, whitespace kept), `charge_level` (`Level`), `source_ordinal` (position among the booking's charge rows in source order). Exact repeated rows stay as separate rows.

`arrest_offense`: `id`, `arrest_id`, `offense_code` (`Offense`), `description`, `source_offenses` (`Offenses`), `source_ordinal`.

`police_beat`: `id`, `agency_id`, `code`, `name`, `geometry` (`jsonb`, Polygon or MultiPolygon). The snapshot's source URL, retrieval time and SHA-256 stay in the acquisition's evidence (`evidence/geography/beat-receipt.json`): the shared import writes `data_source_values` itself, as the source evidence of each field, so a source cannot put a URL or a hash there.

`census_tract_household_income`: `id`, `tract_geoid` (unique), `estimate`, `margin_of_error`, `estimate_annotation`, `margin_of_error_annotation`, `topcoded`, `vintage`.

`household_income_band` (manual records): `id`, `label`, `lower_limit`, `upper_limit`. These replace the bands hard-coded in the website (`arrest-income.js`). A tract is in a band when its estimate is at or above `lower_limit` and below `upper_limit`; a null `upper_limit` means no upper limit. Owner, 2026-12-25: "Keep today's bands". The six records are the ranges and labels of the deleted website file:

| `label`           | `lower_limit` | `upper_limit` |
| ----------------- | ------------- | ------------- |
| Under $25,000     | 0             | 25000         |
| $25,000–$49,999   | 25000         | 50000         |
| $50,000–$74,999   | 50000         | 75000         |
| $75,000–$99,999   | 75000         | 100000        |
| $100,000–$149,999 | 100000        | 150000        |
| $150,000 or more  | 150000        | null          |

Child-row IDs come from the source-name mapping with source IDs `<Booking_No>:incident:<source_ordinal>`, `<Booking_No>:charge:<source_ordinal>` and `<Booking_No>:offense:<source_ordinal>`. No source field can key a charge row (answered question 1), so the position is the key. An incident number cannot key an `arrest_incident` row either: 9,052 of the 41,757 `Arrest Data` rows have none.

Table roles in `meta.catalog` (task 3.2): `arrest`, `arrest_agency_personnel`, `arrest_charge`, `arrest_incident`, `arrest_offense` and `police_beat` are `record`. `census_tract_household_income` and `household_income_band` have no foreign key, so they cannot have a distance from a root; they are `operational`, like `data_annotation_type`. `arrest_incident` is at distance 2, reached from `arrest` by `arrest_id` and from `police_beat` by `police_beat_id`.

A field the agency redacted is stored as the release shows it. The source never fills it from elsewhere.

**How the source fills an `arrest` row** (task 3.4). The record's name is `Booking_No`. A text field holds the cell as `clean()` reads it, and null for a blank. `arrest_date` and `booking_date` hold the date of the cell. `arrest_time` and `booking_time` hold the time of day of the cell; the workbook gives a time as a time on the date `1899-12-30`. On an `arrest_incident` row, `arrestee_home_latitude` and `arrestee_home_longitude` are the point in the Census geocoder's response for that row's home address when it matched. `arrest_latitude`, `arrest_longitude`, `arrest_geocode_method` and `arrest_geocode_quality` are those of the one audit row for that row's arrest location, whatever its quality, and null when there is not exactly one. The beat, the tract and both statuses are found for each row from its own arrest location and home address, by the rules the source already had. `arrestee_home_zip`, `arrestee_race`, `arrestee_sex` and `arrestee_age` are not set from the workbook, which has no such column (task 6). `census_tract_household_income.vintage` is the `vintage` of the income receipt (`ACS2024_Current`).

**Rows of one booking that disagree** (task 3.4). An `arrest` row stores one value for every `Arrest Data` field but `incident number`, `Booking_Address` and `arrest location`, which `arrest_incident` holds for each row. When the rows of a booking disagree on another field, the transform stops before it looks up any officer, and names each booking and field; it picks no value. No booking's rows of the Irving workbook disagree on another field today, so the workbook is transformed: 41,211 `arrest` rows and 41,757 `arrest_incident` rows, 398 bookings with more than one.

`ArrestProfiles` and `AgencyArrestProfiles`, which the source still produces until task 4.2, keep their booking-level beat and income statuses (`conflicting_arrest_locations`, `conflicting_residential_addresses`) unchanged.

### D2. Officer links and identity

An officer of a booking is linked by the TCOLE ID (`PUBLIC_GUID`) on the arrest record, and by nothing else (`link-arrests-by-badge` decision 3). Each of the four officers of a booking (arresting, assisting, transporting, booking) has its own optional TCOLE ID. An officer with a TCOLE ID becomes an `arrest_agency_personnel` row with its role, on the `agency_personnel` row at the arresting agency of the person with that `PUBLIC_GUID`. The source does not call the name resolver. The arrest itself always records `agency_id`, so a booking whose officers have no TCOLE ID is still an Irving arrest. `source_officer_name` is the officer's name as the source wrote it.

`agency_personnel.employee_number` (`text null`, unique with `agency_id`) holds the agency's internal employee number, the identifier the richer CSV uses for the arresting officer. A column is enough because an employee number belongs to one assignment at one agency. If Irving reports that numbers were reassigned, a dated mapping table replaces the column (answered question 2: the acquired data cannot show reuse, so the column stands until the roster arrives).

`agency_personnel.badge_number` holds the assignment's current badge number. Owner decision, 2026-11-22: "agency_personnel.badge_number is the current badge - historical badge numbers are not needed yet". The column already exists: it was created as `agency_officers.badge_number` (`text null`) in `supabase/migrations/20250303232529_initial_schema.sql`, gained the not-blank check `agency_officers_badge_number_not_blank` in `20260702000000_intake_schema_envelope_sync.sql`, and was kept when `20260825000100_rename_officer_to_personnel.sql` renamed the table to `agency_personnel`. This change adds no badge migration. Intake stores no earlier badge numbers; when a roster lists badge history, only the current badge is stored.

`employee_number` is filled only by a source for the roster Irving returns to the Public Information Act request in `docs/requests/irving-pd-employee-roster-2026-11-22-v1.txt`, which asks for names, employee numbers, badge numbers with history, ranks, hire and separation dates, reassignments and a data dictionary. The request may still ask for badge history, but intake stores only the current badge. The roster source maps each roster entry to an existing Irving `agency_personnel` row through the name resolver and fails on duplicate employee numbers and unmatched names. `badge_number` is set by the Irving arrest source for a plain-case badge, on a row whose `badge_number` is empty, and by the owner with `cache set` on the officer's TCOLE record (`link-arrests-by-badge` decisions 1 and 2); the roster source fills it too. Once `employee_number` is filled, the richer CSV resolves officers by `(agency_id, employee_number)`. The same request goes to every other agency whose arrest data names officers only by internal number.

### D3. Annotations

These findings become annotations through the ADR 0040 rules, with message codes from `data_annotation_message`:

- `arrest_officer_not_identified`: bookings that name no officer. One annotation for each agency. Subject: the agency. Value: the number of those bookings. Owner, 2026-12-25, asked how a booking that does not identify the arresting officer is recorded: "One per agency, with a count".
- `arrest_officer_not_matched`: bookings name an officer who does not match the agency's roster. Subject: the agency. Value: the number of those bookings. One annotation for each agency (owner, 2026-12-26: "One per agency, with a count").
- `arrest_without_charge_records`: bookings with no linked charge row. One annotation for each agency. Subject: the agency. Value: the number of those bookings. The message says no charge record is linked; it does not say no charge existed. Owner, 2026-12-26, asked how the 9,447 Irving bookings with no row in the file's Charges sheet are recorded: "One per agency, with a count".
- `arrest_without_beat`: arrests with no beat recorded: none of the arrest's `arrest_incident` rows has a beat. One annotation for each agency. Subject: the agency. Value: the number of those arrests. Open question 8 asks about an arrest of which some incidents have a beat and others have none. Owner, 2026-12-25, asked where the annotation goes when an arrest has no police beat recorded: "One per agency, with a count". This agrees with the owner's earlier answer Q34.
- `arrest_without_neighborhood_income`: arrests with no neighborhood income recorded: none of the arrest's `arrest_incident` rows has a residential tract with an income estimate. One annotation for each agency. Subject: the agency. Value: the number of those arrests. Owner, 2026-12-26: "missing data is skipped and an annotation is added", and annotations of this kind are "One per agency, with a count"; owner, 2026-12-27, on the income table's Percentage column: "Percent of all arrests", where "the page says how many arrests have no neighborhood income" (answered question 13). Irving has 12,053: 12,029 with no residential tract and 24 whose tracts have no estimate.
- No annotation counts arrests with no district. The main session explained to the owner that Irving's `District` column is filled on 6,867 of 41,211 arrests, has 331 values of which 26 match a police beat code, and that the file does not say what it means, and asked: "Want me to take the district table off the officer's arrest section until Irving answers, and remove the 'No district is recorded' annotation I just added?" Owner, 2026-12-28: "yes, remove the district table and the annotation". The finding `arrest_without_district`, added earlier that day, is removed, and its annotation on Irving Police Department is removed through `data transform`, `data generate` and `data up`. What `District` means is a question for Irving PD. `arrest.source_district` and the `source_district` dimension of `site_arrest_breakdown` (D4) stay as they are; the site stops reading the dimension.

An agency with no such booking gets no annotation for that code.

**How the findings are reported** (task 3.5). This follows the convention the repository already has; nothing new is added.

- A finding about a record the source does not emit goes in `metadata.defects` of a partial update (`action: PATCH`) that names the record by selector and changes no field (ADR 0034, ADR 0040). `sources/lib/state-authority-findings.ts` does this for a licensing authority, and CourtListener, Clearinghouse and PSV use it. The Irving source emits one such `Agencies` record, with the selector `{ name: "Irving Police Department" }`, every time it runs, with an empty list when there is no finding, so an earlier finding is resolved.
- A finding carries its code and its message text, as every source's findings do today. `data_annotation_message` does not exist yet (task 4.1 of `supply-site-display-data` is open) and `data_annotation` has no code column; the code is part of the annotation's stable name. Tasks 4.2 and 4.3 of `supply-site-display-data` move every existing finding code to a message code, these with them.
- The count is the finding's `value`. The finding's key is its code and field (`arrests`), and its source record ID is fixed, so a changed count updates the same annotation and keeps its ID.
- The messages: "No police beat is recorded for 40 of this agency's arrests.", "No neighborhood income is recorded for 25 of this agency's arrests.", "The records for 3 of this agency's arrests do not name the arresting officer.", "The records for 12 of this agency's arrests name an arresting officer who is not matched to an officer on this agency's roster.", "No charge record is linked to 9 of this agency's arrests."

### D4. Views replace the aggregate tables

The views follow ADR 0050, as the sibling `site_*` views do. Each name starts with `site_`. Each is a materialized view defined in `supabase/migrations/`, created `with no data`, with a unique index on its own key. `public.refresh_site_projections(as_of)` refreshes each one after it fills `reached_record`. Each counts reached records only: `arrest` rows in `reached_record` with `published` true, the `arrest_charge` and `arrest_offense` rows of those arrests, and officer links whose `arrest_agency_personnel` row and `agency_personnel` row are both in `reached_record` with `published` true. A scope with no reached arrest has no row. A view has no `meta.catalog` role (the catalog holds tables) and no grant (no migration grants on a `site_*` view).

- `site_arrest_coverage`: one row per scope (`agency_id`, or `agency_id` plus `agency_personnel_id`): first and last month, distinct bookings, source arrest rows, charge rows, distinct charge records (complete code, literal and level tuples per booking), bookings with and without linked charges, offense rows, distinct offense records, bookings with linked offenses, bookings with no resolved officer (agency scope only), bookings with no beat, bookings with no income band, the source namespace of the scope's bookings. Its key is `(agency_id, agency_personnel_id)`; `agency_personnel_id` is null on the agency's row. Its columns:

  | Column                             | Measure                                                                                        |
  | ---------------------------------- | ---------------------------------------------------------------------------------------------- |
  | `agency_id`                        | the scope's agency: the arrest's agency, or the agency of the officer's `agency_personnel` row |
  | `agency_personnel_id`              | null on the agency's row                                                                       |
  | `first_month`, `last_month`        | first and last month of `arrest_date`, as `YYYY-MM`                                            |
  | `arrest_count`                     | distinct bookings                                                                              |
  | `source_arrest_row_count`          | source arrest rows (the sum of `source_row_count`)                                             |
  | `charge_row_count`                 | charge rows                                                                                    |
  | `distinct_charge_record_count`     | distinct charge records                                                                        |
  | `arrest_with_charge_count`         | bookings with linked charges                                                                   |
  | `arrest_without_charge_count`      | bookings without linked charges                                                                |
  | `offense_row_count`                | offense rows                                                                                   |
  | `distinct_offense_record_count`    | distinct offense records (complete code, description and source offenses tuples per booking)   |
  | `arrest_with_offense_count`        | bookings with linked offenses                                                                  |
  | `arrest_without_officer_count`     | bookings with no resolved officer; null on an officer's row                                    |
  | `arrest_without_beat_count`        | bookings none of whose incidents has a beat                                                    |
  | `arrest_without_income_band_count` | bookings none of whose incidents has a tract with an income estimate in a band                 |
  | `source_namespace`                 | the one source namespace of the scope's bookings                                               |

  **Bookings with no beat and with no income band, for each scope** (`supabase/migrations/20261227020000_arrests_without_beat_or_income_band.sql`). Both columns are on an agency's row and on an officer's row, and each is at most the row's `arrest_count`. `arrest_without_beat_count` counts the scope's bookings that are in no `arrest_beat` row of `site_arrest_breakdown`; on an agency's row it is the number the `arrest_without_beat` annotation holds (D3). Both use one definition, a booking none of whose incidents has a beat, so open question 8 does not stop the column. Owner, 2026-12-27, asked what an officer's beat map shows about the officer's arrests with no beat: "Intake adds a per-officer count" (answered question 12). `arrest_without_income_band_count` counts the scope's bookings that are in no `income_band` row of `site_arrest_breakdown`; on an agency's row it is the number the `arrest_without_neighborhood_income` annotation holds (D3) while every income estimate is in a band, as every estimate is today. Owner, 2026-12-27: "Percent of all arrests" (answered question 13): the share of an income row is its `arrest_count` out of the scope's `arrest_count`, and the page says how many arrests have no neighborhood income. The Irving agency's row has 41,211 bookings, 12,464 with no beat and 12,053 with no income band; the officer with the most arrests has 640, 165 with no beat and 138 with no income band.

  **The source namespace of a scope's bookings** (`supabase/migrations/20261228000000_arrest_source_namespace.sql`). Owner, 2026-12-27, asked whether the arrest section names its source: "Yes, intake adds the source" (answered question 14). Owner, 2026-12-28, asked whether the line "Source: {source} · Updated {date}" keeps the date: "Source only". So the view has a source and no date. `source_namespace` is text, on an agency's row and on an officer's row, and is never null. Its value is the text the website shows today from `arrest_profile.coverage.source`: the source namespace, `gov/irvingtx/arrests` for Irving. The database holds no reader-facing name of a source and this change adds none.

  The value comes from `arrest.data_source_values`, where each field of an arrest has a `source_namespace`. The source namespaces of a booking are the `source_namespace` values of every field in its `data_source_values`; no field is chosen. The source namespaces of a scope are the distinct values over all the scope's bookings. A scope with exactly one has it in `source_namespace`. With any other number the refresh fails: the function `public.site_arrest_scope_source_namespace(agency_id, agency_personnel_id, source_namespaces)`, which the view's query calls for each scope, raises and names the scope and the namespaces. That is the case when the scope's bookings have two or more namespaces, when one booking has fields from two, when a field has no `source_namespace`, and when a booking has no field. The view holds no list, and no code picks one namespace of several. `refresh_site_projections` is not changed, and the refresh of a database with no reached booking succeeds, because the function is called only for a scope. One column and a failing refresh, instead of a list column or a view with one row for each scope and source, is the main session's decision of 2026-12-28 from the owner's two answers and `AGENTS.md` (build only what the current requirement needs; data that does not fit fails loudly); the owner was not asked to choose between them. Today every scope has one namespace: each of the 332 Irving scopes has `gov/irvingtx/arrests`. When a second source fills fields of the same bookings (D6), this rule must be decided again: open question 9.

- `site_arrest_breakdown`: one row per scope, dimension and bucket, with `arrest_count`, `charge_row_count` and `distinct_charge_record_count` (`supabase/migrations/20261227010000_site_arrest_breakdown.sql`). The scopes are those of `site_arrest_coverage`. Its key is `(agency_id, agency_personnel_id, dimension, bucket)`; `agency_personnel_id` is null on an agency's rows. `dimension` and `bucket` are text. A bucket is the value as the row stores it, or the ID of the row it refers to, so the website joins `police_beat` and `household_income_band` by ID and matches no code or label. The date and time buckets have the form the `breakdowns` JSON had.

  | `dimension`         | `bucket`                                                                                                    |
  | ------------------- | ----------------------------------------------------------------------------------------------------------- |
  | `year`              | `arrest_date` as `YYYY`                                                                                     |
  | `month`             | `arrest_date` as `YYYY-MM`                                                                                  |
  | `iso_week`          | `arrest_date` as its ISO year and week, `2024-W03`                                                          |
  | `day_of_week`       | `arrest_date` as `Sun`, `Mon`, `Tue`, `Wed`, `Thu`, `Fri` or `Sat`                                          |
  | `hour`              | `arrest_time` as its hour, `00` to `23`                                                                     |
  | `source_district`   | `arrest.source_district`                                                                                    |
  | `arrest_beat`       | `arrest_incident.police_beat_id`                                                                            |
  | `beat_status`       | `arrest_incident.beat_status`                                                                               |
  | `residential_tract` | `arrest_incident.residential_tract_geoid`                                                                   |
  | `income_band`       | `household_income_band.id` of the band that holds the tract's `census_tract_household_income.estimate` (D1) |
  | `charge_code`       | `arrest_charge.charge_code`                                                                                 |
  | `charge_literal`    | `arrest_charge.charge_literal`, as stored                                                                   |
  | `charge_level`      | `arrest_charge.charge_level`                                                                                |

  | Column                         | Measure                                                                                                                                                                                                                                     |
  | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `arrest_count`                 | distinct bookings in the bucket                                                                                                                                                                                                             |
  | `charge_row_count`             | in `charge_code`, `charge_literal` and `charge_level`: the charge rows with that code, text or level. In every other dimension: all the charge rows of the bucket's bookings                                                                |
  | `distinct_charge_record_count` | in `charge_code`, `charge_literal` and `charge_level`: the distinct charge records with that code, text or level, per booking. In every other dimension: the distinct charge records of the bucket's bookings, as in `site_arrest_coverage` |

  **A booking with several values counts once in each.** The arrest beat, beat status, residential tract and income band of a booking come from its `arrest_incident` rows, so one booking can have several. Owner, 2026-12-27, asked how booking 2601508, with one incident in beat 52 and one in beat 23, is counted in the per-beat numbers (and the bookings whose incidents list two home addresses, for the income numbers): "Once in each beat". The option the owner chose reads: "Booking 2601508 counts as 1 arrest in beat 52 and 1 arrest in beat 23. The agency total still counts it once, so the beat numbers add up to 2 more than the agency total. Same idea as civil cases: one case counts once in each place it is linked to." So in each of these four dimensions a booking counts once in each value that any of its incidents has, however many of its incidents have that value. The scope's total, `site_arrest_coverage.arrest_count`, counts the booking once. The rows of one dimension can therefore sum to more than that total. The Irving agency's beat rows sum to 28,749 for 28,747 bookings with a beat (bookings 2601508 and 2601944 are each in two beats), and its tract rows sum to 29,184 for 29,182 bookings with a tract.

  **A booking with no value is in no row of that dimension.** Owner, 2026-12-26: "missing data is skipped and an annotation is added". A booking with no `arrest_time`, no `source_district`, no incident with a beat, no incident with a tract, or no tract with an income estimate in a band has no row in that dimension, and no bucket stands for a missing value. So the rows of one dimension can also sum to less than the total. The annotation `arrest_without_beat` (D3) holds the agency's number of bookings with no beat, and `arrest_without_neighborhood_income` the number with no income estimate; `site_arrest_coverage` holds both numbers for each scope (`arrest_without_beat_count`, `arrest_without_income_band_count`). No annotation holds the number with no district: the owner removed it on 2026-12-28 (D3). No annotation holds the number with no time: no Irving booking lacks `arrest_time`.

  **Charges are counted by their text too** (`supabase/migrations/20261228010000_arrest_charge_literal_breakdown.sql`). The owner was asked how the charge tables of an officer's page read, and answered on 2026-12-28: "keep it as text (as it was before) and standardization will happen later" (answered question 15). The `charge_literal` dimension has one bucket for each `arrest_charge.charge_literal` value, as stored: no letter case is changed, no space is removed, and two spellings are two buckets. Its three counts follow the rules of the `charge_code` dimension: a booking counts once in each text its charge rows have; `charge_row_count` is the charge rows with that text; `distinct_charge_record_count` is the distinct (code, literal, level) records with that text, per booking. A booking with no charge row is in no row of the dimension. The `charge_code` dimension stays. These rows are the tables the `breakdowns` JSON had: `arrests_by_offense`, `charge_rows_by_offense` and `distinct_charge_records_by_offense` are keyed by `Charge_Literal` of the `Charges` sheet (the source named that field `offense`); no table is built from the `Offenses` sheet. The view's query, run read-only on the shared local database on 2026-12-28, gives the same keys and the same three counts as the `agency_arrest_profile` and `arrest_profile` rows there: 7,386 texts for the Irving agency, 242 for the officer with 640 arrests, and all 23,300 rows of the other officers, with no difference. Example: that officer's "DRIVING WHILE INTOXI" has 340 bookings, 507 charge rows and 342 distinct charge records. The Irving charge rows have 7,386 texts and 710 codes.

  `income_status` is not a dimension: the `breakdowns` JSON had `by_income_status`, and this list has the income band in its place. The view has no income band row until `household_income_band` has its records (task 3.6).

An agency's numbers come from all its bookings. An officer's numbers come from bookings linked through `arrest_agency_personnel` with the role `arresting`; links with another role are not counted (`link-arrests-by-badge` decision 7). Agency totals are never sums of officer rows. A booking with several charge categories counts once in each category, as today.

The `cells` joint counts in the current JSON are not reproduced: any joint count is a `group by` over the rows.

### D5. Original files

The original files stay in private acquisition storage, as today. Normalized private files keep every field the tables hold.

### D6. The richer CSV

Before any import, task 6.1 records the CSV's headers (names only, never values), its row unit, and whether its rows carry `Booking_No`. If they do, every field it supplies (race, sex, age, home ZIP, beat and any other column) fills the `arrest` row for that booking. If they do not, the CSV is a separate set of arrests and needs its own design; the change stops there and reports the options.

A second source that fills fields of the bookings the workbook made gives those bookings two source namespaces. `site_arrest_coverage.source_namespace` holds one, and the refresh fails for a scope with two (D4). Before the CSV is imported, the rule for that column must be decided again: open question 9.

### D7. Website boundary

The website build reads arrest data only through `site_arrest_coverage`, `site_arrest_breakdown`, `police_beat`, `census_tract_household_income`, `household_income_band` and the arrest annotations, to show the counts and breakdowns the site already shows. It does not read or publish any other `arrest`, `arrest_charge`, `arrest_offense` or `arrest_agency_personnel` field, such as an arrestee's name, address, booking number or arrest location. Publishing any of them needs a new OpenSpec change.

### Website follow-up (cross-repo note, not intake tasks)

- Read `site_arrest_coverage`, `site_arrest_breakdown`, `police_beat`, `census_tract_household_income` and `household_income_band` instead of `arrest_profile.coverage`, `arrest_profile.breakdowns` and `agency_arrest_profile`.
- The personnel beat map gets its polygons from `police_beat` through the officer's agency, a recorded foreign key.
- Show the arrest annotations where the arrest counts appear.
- Read no other arrest-record field (D7).
- The charge tables read the `charge_literal` rows of `site_arrest_breakdown` and show each bucket as stored (answered question 15).

## Risks / Trade-offs

- [A later website change reads a record field by accident] → D7 is a spec requirement; a website change that reads more must come with its own OpenSpec change.
- [A source ingests a field the agency did not release] → Each source stores only what the agency's public release shows; redacted fields stay redacted.
- [Child-row IDs depend on source order] → If Irving re-exports with rows reordered, child IDs move to other rows. Detect it: a re-import that changes a child row's content under the same ID fails the comparison and is reported (answered question 1).
- [Many bookings with an officer who is not matched] → The transform of 2026-12-23 left 6,589 of 41,211 bookings with no resolved officer, from 264 unmatched names. They give one `arrest_officer_not_matched` annotation on the agency, with the count. Every booking in the workbook names an officer, so `arrest_officer_not_identified` has nothing to count for Irving today.
- [The roster request takes weeks or is narrowed] → Employee and badge numbers stay null until it arrives; the workbook import does not wait for it.
- [`map-arrests-by-beat` is in flight against the JSON contract] → Its beat data moves to `police_beat`; that change's tasks need updating.
- [Website arrest sections break until the website follow-up] → Accepted by the owner.

## Migration Plan

1. Migrations: new tables and `employee_number`; views; drop `arrest_profile` and `agency_arrest_profile`.
2. Update the source; add `HouseholdIncomeBand` manual records.
3. Apply the migrations forward (`npx supabase migration up`) and import through `data up`, on a database with no other rebuild in progress; integrity checks. The shared database is not reset.
4. Rebuild production; deploy the website follow-up.

Rollback: revert the source, and add a migration that reverses these migrations, applied forward. The shared database is not reset.

## Answered Questions

These were the open questions of this design. Questions 3 to 5 are owner answers of 2026-12-25. Questions 1 and 2 are questions of fact, answered from the acquired Irving data on 2026-12-25. Question 6 is answered by ADR 0050. Question 7 is an owner answer of 2026-12-25. Questions 8 and 9 are owner answers of 2026-12-26. Question 10 is an owner answer of 2026-12-27, and question 11 an owner answer of 2026-12-26. Questions 12 to 14 are owner answers of 2026-12-27.

1. **Is the order of charge and offense rows within a booking stable across Irving exports? If not, which source field can key a charge row?**
   - The dev workspace holds one Irving export. Every copy of `arrests.xlsx` (the private input and the one acquire folder that kept a copy) has the same SHA-256, so no two exports exist to compare. Order across exports is not confirmed.
   - No source field can key a charge row. `Charges` has four columns and no row identifier, and 160,462 of its 179,916 rows are exact repeats of another row (44,325 distinct repeated rows). `Offenses` has four columns, no row identifier and no exact repeats.
   - Within the one export, `Charges` rows are grouped by booking in rising `Booking_No` order, and in 16,722 of the 16,760 bookings with several charge rows the rows are in `Charge_Literal` order. `Offenses` rows are not grouped by booking.
   - Consequence, as this design already states: the position in source order is the key (`source_ordinal`, D1), and a re-import that changes a child row's content under the same ID fails the comparison and is reported (Risks).
2. **Can Irving employee numbers change or be reused?**
   - The acquired data cannot answer this. The workbook has no employee-number column, and `Police_Arrests_20250718.csv`, the file that names officers by employee number, is not in the dev workspace. Only the roster Irving returns can confirm reuse (task 5.2).
   - What the workbook shows about its badge column: `Arr_Officer_Badge` has 459 values and `Arrest_Officer_Name` has 619. 86 badge values appear with more than one officer name (for 61 of them the names' arrest dates overlap; for 25 they follow one another), and 58 names appear with more than one badge value. Spelling differences in names are not separated from different people in these counts.
   - Consequence, as this design already states: `agency_personnel.employee_number` stays a column (D2). If the roster reports reassigned numbers, a dated mapping table replaces it.
3. **Attach "no beat" findings to the arrest or to the agency?** Owner, 2026-12-25: "One per agency, with a count" (D3).
4. **One annotation per booking without an identified officer, or one per agency with a count?** Owner, 2026-12-25: "One per agency, with a count" (D3).
5. **Income band limits and labels: keep today's website bands, or new ones?** Owner, 2026-12-25: "Keep today's bands" (D1).
6. **Which names do the views take, and are their rows limited to reached records?** This was open question 3. ADR 0050 (Proposed, 2026-12-23) is later than this design and answers it: the website reads `site_*` views, so the views are `site_arrest_coverage` and `site_arrest_breakdown`, and they count reached records only, as the sibling `site_*` views do (D4). Owner ruling, 2026-12-23: task and design text that contradicts the current architecture is rewritten to match it.
7. **398 bookings are on more than one row of Irving's file, and those rows carry different incident numbers. What does the one `arrest` row store for the incident number?** This was part of open question 1. Owner, 2026-12-25: "keep every incident number". The option the owner chose reads: "One arrest record per booking, with all of its incident numbers stored as a list in the order Irving gives them. Nothing from the source is dropped." The column was `arrest.incident_numbers`; answered question 9 replaces it with `arrest_incident.incident_number`, one row for each source row (D1).
8. **`arrest_without_charge_records`: one annotation for each arrest with no charge row, or one for each agency with a count?** This was open question 6 (task 3.5). The owner was asked: "9,447 bookings have no row in the file's Charges sheet. The design asks for a data annotation on each one. How should that be recorded?" Owner, 2026-12-26: "One per agency, with a count". The option the owner chose reads: "One annotation on Irving PD: "No charge record is linked to N of this agency's arrests." Same as your three earlier answers." (D3).
9. **`Booking_Address` and `arrest location` that differ between the rows of one booking: what is stored?** This was open question 1 (task 3.4). The owner was asked: "I looked at the five bookings whose rows disagree. In each, every row is a different incident, and the address and arrest location belong to that incident. Example, booking 2601511: row 40721 is incident 260305579 at 1380 HORSETAIL; row 40722 is incident 260305569 at N O CONNOR RD/W UNION BOWER RD. You already chose to keep every incident number. How should the address and location be stored?" Owner, 2026-12-26: "Keep them with each incident". The option the owner chose reads: "One arrest per booking, and under it one entry per row of the file: incident number, address and arrest location together, in Irving's order. Nothing is dropped, and the map can place each incident at its own location." The table is `arrest_incident` (D1).
10. **An arrest whose incidents are in different beats or tracts: how is it counted in `site_arrest_breakdown`?** This was the first part of open question 8 (task 4.1). The owner was asked how booking 2601508, one of the 2 Irving bookings with incidents in two different beats (one incident in beat 52 and one in beat 23), is counted in the per-beat arrest numbers, and was told that the same rule would apply to the 5 bookings whose incidents list two different home addresses, for the neighborhood income numbers. Owner, 2026-12-27: "Once in each beat". The option the owner chose reads: "Booking 2601508 counts as 1 arrest in beat 52 and 1 arrest in beat 23. The agency total still counts it once, so the beat numbers add up to 2 more than the agency total. Same idea as civil cases: one case counts once in each place it is linked to." (D4).
11. **What is the bucket for a booking with no value in a dimension of `site_arrest_breakdown`?** This was the first part of open question 3 (task 4.1). Owner, 2026-12-26: "missing data is skipped and an annotation is added". The booking is in no row of that dimension (D4).
12. **What does an officer's beat map show about the officer's arrests with no beat?** The owner was asked: "Beat map on an officer's page: some of an officer's arrests have no beat. Example: the Irving officer with the most arrests has 640; 475 have a beat and 165 do not. Today the database has the no-beat count only for the whole agency (12,464), not per officer. What should the officer's beat map show about the arrests with no beat?" Owner, 2026-12-27: "Intake adds a per-officer count". The option the owner chose reads: "Intake stores how many of each officer's arrests have no beat (165 in the example), and the officer's page shows that." The column is `site_arrest_coverage.arrest_without_beat_count`, on every scope's row (D4).
13. **What does the Percentage column of the income table show?** The owner was asked: "Income table: the design has a Percentage column. Example row for Irving: "$50,000–$74,999" has 16,248 arrests. Out of all 41,211 arrests that is 39.4%, and the six rows then add up to 70.8% because 12,053 arrests have no neighborhood income. What should the Percentage column show?" Owner, 2026-12-27: "Percent of all arrests". The option the owner chose reads: "16,248 of 41,211 = 39.4%. Uses a number already in the database. The column adds up to 70.8% for Irving, and the page says how many arrests have no neighborhood income." The number of a scope's arrests with no neighborhood income is `site_arrest_coverage.arrest_without_income_band_count` (D4), and the agency has the annotation `arrest_without_neighborhood_income` (D3), by the owner's answers of 2026-12-26 ("missing data is skipped and an annotation is added"; "One per agency, with a count"). No annotation is added for other missing data.
14. **Does the arrest section of an officer's page name its source?** The owner was asked: "Arrest section on an officer's page: the site's rules say each section of this kind names its source (for Irving arrests, the Irving Police Department arrest records). The new arrest view in the database does not carry the source, so the page cannot show it without a change. Should the arrest section name its source?" Owner, 2026-12-27: "Yes, intake adds the source". The owner was then asked: "The line under an officer's arrest section reads today: "Source: {source} · Updated {date}". You said intake adds the source to the arrest view. The view has no updated date either. Should the line keep the date?" Owner, 2026-12-28: "Source only". `site_arrest_coverage.source_namespace` holds the source, and the view has no date (D4).
15. **How do the charge tables of an officer's page read?** The owner was asked how the charge tables should read: today each row is the charge text as Irving wrote it, for example "DRIVING WHILE INTOXI" 340, and `site_arrest_breakdown` counted by Irving's charge code, so that one charge is split across rows such as "54040009" 195 and "54040012" 75, with no text. Owner, 2026-12-28: "both sound terrible - it seems like text is needed and it should be standardized (and maybe a statute link) - no user is going to understand 54040009". Then, owner, 2026-12-28: "keep it as text (as it was before) and standardization will happen later". So `site_arrest_breakdown` has the dimension `charge_literal`, which counts by the stored charge text (D4), and the `charge_code` dimension stays. Standardized charge names and statute links are later work and nothing is built for them (Non-Goals).

## Open Questions

Found while starting the tasks on 2026-12-25. Each stops the task named.

1. **`Booking_Address` and `arrest location` that differ between the rows of one booking** (task 3.4). Answered by the owner on 2026-12-26: "Keep them with each incident" (answered question 9). `arrest_incident` holds one row for each `Arrest Data` row.
2. **`arrest_officer_not_matched`** (task 3.5). Answered by the owner on 2026-12-26: "One per agency, with a count". One annotation on the agency holds the number of bookings whose named officer matches no roster entry.
3. **Rows of `site_arrest_breakdown` that D4 does not define** (task 4.1). The bucket for a booking with no value in a dimension is answered (answered question 11): the booking is in no row. Still open:
   - The owner's answer adds an annotation for missing data. `arrest_without_beat` and `arrest_without_neighborhood_income` exist (answered question 13: the second counts the bookings with no residential tract, 12,029 of Irving's, together with those whose tracts have no income estimate). Bookings with no `source_district` (34,344 of Irving's 41,211) have no annotation: owner, 2026-12-28, "yes, remove the district table and the annotation" (D3). What `District` means is a question for Irving PD. No Irving booking lacks `arrest_time`. This part is closed.
   - The website change `show-neighborhood-income` asks for rows D4 does not define: the agency count for each personnel row, an Unknown row and a No recorded date row. The website change `map-arrests-by-beat` asks for a row for arrests with no beat. The view has none of these rows. The number of a scope's arrests with no beat and with no income band is answered: each is a column of `site_arrest_coverage`, not a row (answered questions 12 and 13). What are the other rows? `arrest.arrest_date` is `not null`, so no booking is without a date.
4. **How the source reports a finding about the agency, and message codes** (task 3.5). Answered on 2026-12-26 by the repository's existing convention (D3, "How the findings are reported"): a partial update of the agency by selector carries the findings, and each finding carries its code and message text until `supply-site-display-data` adds message codes.
5. **The richer CSV has no `Booking_No` column** (task 6.1, read on 2026-12-29 from the owner's copy; the file is not in the dev workspace). `Police_Arrests_20250718.csv` has 116,014 rows and 65 columns: `IncidentNum`, `ArrestYr`, `ArrestNumber`, `ArArrestDate`, `ArArrestTime`, `ArBkDate`, `ArLAddress`, `ArLApt`, `ArLZip`, `ArLCity`, `ArState`, `ArLCounty`, `ArLRA`, `ArLBeat`, `ArLDistrict`, `ArLSector`, `ArADOW`, `ArPremises`, `CFS_Number`, `ArOfcr1`, `ArOfcr2`, `Transport1`, `Transport2`, `Transport3`, `Search1`, `ArAction`, `ArWeapon`, `ArOSR`, `ArResisted`, `ArCurrLoc`, `ArCond`, `ArMedFlag`, `ArMedLoc`, `ArOpComm`, `ArresteeName`, `NickName`, `AliasName`, `BirthPlace`, `Age`, `AgeAtArrestTime`, `HAddress`, `HApt`, `HZIP`, `HCity`, `HState`, `HRA`, `HBeat`, `Height`, `Weight`, `Hair`, `Eyes`, `Race`, `Ethnic`, `Sex`, `Tatoo`, `TatooComment`, `Occupation`, `JobSchStatus`, `Employer`, `Drug`, `DrugRelated`, `DrugType`, `ClothingWorn`, `Expunged`, `UpZDate`. One row is one arrest: `ArrestNumber` has 116,014 distinct values, one per row. `IncidentNum` has 110,470 distinct values and `CFS_Number` 107,869. No column is named `Booking_No`, so task 6.2 stops here: joining these rows to `arrest` needs a key the owner or Irving PD confirms (whether `ArrestNumber` is the workbook's booking number).
6. **`arrest_without_charge_records`** (task 3.5). Answered by the owner on 2026-12-26: "One per agency, with a count" (answered question 8). One annotation on the agency holds the number of bookings with no linked charge row.
7. **The date for an officer lookup** (task 3.4). Irving's lookup passes no date, because each officer had one arrest profile for all arrests (`shared-officer-matching` decision 19). An `arrest_agency_personnel` row links one arrest, which has a date. Should the lookup pass the arrest date, so that an officer with two periods of service at Irving is linked on the `agency_personnel` row of that period? Until answered, the lookup is unchanged.
8. **An arrest whose incidents are in different beats or tracts** (tasks 3.5 and 4.1). Each `arrest_incident` row has its own beat, beat status, tract and income status. In the Irving workbook 2 bookings have incidents in two different beats, 2 have incidents in two different tracts, and 1 booking has one incident with a beat and one with none.
   - `site_arrest_breakdown` (D4): answered by the owner on 2026-12-27: "Once in each beat" (answered question 10). The booking counts once in each beat, beat status, tract and band that any of its incidents has, and once in the scope's total.
   - `arrest_without_beat` (D3): is an arrest counted when none of its incidents has a beat, or when any of its incidents has none? Today the source counts an arrest when none of its incidents has a beat, which is what the message says ("No police beat is recorded for N of this agency's arrests."). The two readings differ by 1 booking in the Irving workbook. `site_arrest_coverage.arrest_without_beat_count` and the `arrest_beat` rows of `site_arrest_breakdown` use the first reading too (12,464 for Irving; the second gives 12,465), so the three agree; an answer for the second reading changes all three.
9. **The source that `site_arrest_coverage` carries** (task 4.1e; answered question 14).
   - Answered and built: `site_arrest_coverage.source_namespace` holds the one source namespace of the scope's bookings, and the refresh fails when a scope does not have exactly one (D4). The owner's answers are "Yes, intake adds the source" (2026-12-27) and "Source only" (2026-12-28). The choice of one column with a failing refresh is the main session's, from those answers and `AGENTS.md`.
   - Still open: what a scope shows when its bookings have more than one source namespace. `arrest` is agency-agnostic and nothing limits an agency's arrests to one source namespace, and `data_source_values` names a source for each field, so one arrest can have fields from two. D6 is the example: when the rows of `Police_Arrests_20250718.csv` carry `Booking_No`, a second source fills `arrestee_race`, `arrestee_sex`, `arrestee_age` and `arrestee_home_zip` on the Irving arrests the workbook made. From that import on, the refresh fails for every Irving scope until this is decided. The second source does not exist yet. Also not asked: whether a page shows a reader-facing name of the source instead of the namespace, which needs a stored name for each source.
