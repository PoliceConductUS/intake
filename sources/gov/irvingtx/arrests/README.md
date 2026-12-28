# Irving arrest analytics

## Overview

The source imports agency and officer aggregates from the complete Irving workbook and explicitly acquired geographic evidence. It does not choose a primary charge.

An arrest is linked to an officer by the officer's TCOLE ID (`PUBLIC_GUID`) and by nothing else (ADR 0051, OpenSpec change `link-arrests-by-badge`). Each booking gives up to four officers, each with a role: `arresting`, `assisting`, `transporting` and `booking`. The source compares no badge and no name; the transform data context fills the TCOLE ID of an officer that has none.

## Private acquisition inputs

Under `<workspace>/gov/irvingtx/arrests/source/`, where `<workspace>` is `$INTAKE_WORKSPACE`:

- `arrests.xlsx`: original workbook, with Arrest Data, Charges and Offenses sheets.
- `geography/acquisition-receipt.json`: SHA256 pins for the original workbook, source workbook used for both enrichment datasets, original location-audit workbook and its CSV export, plus source/sheet/conversion metadata.
- `geography/arrest-location-audit.xlsx` and `.csv`: original coordinate audit and complete sheet export (all source columns). CSV columns include arrest location, Latitude, Longitude, Geocode_Method and Geocode_Quality. The importer verifies file hashes and row count.
- `geography/beat-polygons.geojson` and `beat-receipt.json`: official Irving polygon snapshot and its receipt. Acquisition checks only that the receipt's `sha256` equals the hash of the polygon file. It requires and validates no other receipt field, and copies the whole receipt into the provenance.
- `geography/address-tract-map.json`, `geocode-acs2024-*-input.csv`, and matching output CSVs: residential Census geocode evidence. Original address hashes, submitted address components, response identities and matched tract/state/quality must agree.
- `arrest-officer-tcole-ids.csv`: optional. The TCOLE ID file (see "The TCOLE ID file"), placed by a person beside `arrests.xlsx`.
- `geography/acs2024-state-*.json` and `income-receipt.json`: raw Census ACS 2024 five-year B19013 responses and their receipt. The receipt must have `dataset` `2024/acs/acs5`, `table` `B19013` and `vintage` `ACS2024_Current`; no other receipt field is checked.

Acquisition copies the original workbook to `<sourceDir>/evidence/arrests.xlsx` and the full geographic evidence bundle to `<sourceDir>/evidence/geography`. These contain private addresses and names; they are not public website artifacts. Normalized booking records also remain private. Old first-charge-only normalized files are rejected, and so is a normalized booking written before the four officers were kept (it has `officerNames` and no `officers`): run `data acquire gov/irvingtx/arrests` again before a transform.

Run the ordinary `data acquire gov/irvingtx/arrests`, `data transform gov/irvingtx/arrests`, `data generate gov/irvingtx/arrests`, and `data up` commands with the intended workspace/database configuration. Inspect generated changes before applying. `data verify` verifies the applied chain; repeated transform/generate must yield an empty diff.

## The TCOLE ID file

`arrest-officer-tcole-ids.csv` has one row for each officer of each booking: each role of each booking that the workbook gives an officer for. Its columns are `booking_no`, `role`, `badge`, `name` (empty for a booking officer), `tcole_public_guid` and `filled_by`.

- **Output.** The transform command writes `<state>/arrest-officer-tcole-ids.csv` on every run from what the data context returns: every officer with the TCOLE ID the officer was linked with and how it was filled (`file`, `badge and name`, `badge alone`, `name alone`, `saved name match`); both are empty for an officer with no TCOLE ID. Beside it the command writes `<state>/arrest-badge-report.json`: the totals of the run, every badge with its names, and the list of cases for Irving PD that the file cannot settle. The report names an officer by the source's own ID only; neither file holds a canonical ID.
- **Input, optional.** A person places a copy at `<workspace>/gov/irvingtx/arrests/source/arrest-officer-tcole-ids.csv` and fills `tcole_public_guid` on rows that have none. `acquire.ts:acquire` puts each `tcole_public_guid` on the officer of that booking and role in the normalized booking (`tcole-id-file.ts:applyTcoleIdFile`) and copies the file to `<sourceDir>/evidence/`. It reads no roster and matches nothing. A file that the transform command wrote is a valid input as it is; `filled_by` is not read. With no placed file no officer has a TCOLE ID from a file, and every run fills the same officers from the saved matches.
- After a change of the placed file, run acquire, transform, generate and `data up` again.

## Website data contract

`public.agency_arrest_profile` has one record per agency, joined through `agency_id`. It includes all supplied bookings, whether or not an officer is linked. `public.arrest_profile` is one record for each `agency_personnel_id` with an `arresting` link; its aggregates cover only the bookings that officer is the arresting officer of. Do not sum officer profiles to derive agency totals.

Both tables expose `coverage` and `breakdowns` JSON. On both tables `coverage` also carries `source: "gov/irvingtx/arrests"`, `agency: "Irving Police Department"`, and `provenance`, the provenance object written by acquire. `provenance.workbook.name` is `arrests.xlsx`, the name of the file that acquire reads. Coverage counts:

- `totalArrests`: distinct Booking_No values.
- `sourceArrestRows`: original arrest rows, including repeated bookings.
- `chargeRows`: every linked source charge row, including exact repeats.
- `distinctChargeRecords`: unique complete code/literal/level tuples within each booking. This is not a certified count of distinct legal charges because the supplied Charge value is not a unique identifier.
- `arrestsWithLinkedCharges` and `arrestsWithoutLinkedCharges`: booking-level linkage coverage. Missing links do not establish absence of legal charges.
- `offenseRows`, `distinctOffenseRecords`, `arrestsWithLinkedOffenses`: separate Offenses-sheet coverage.
- `firstMonth`, `lastMonth`: observed source period.

The agency additionally exposes `audit`, the source row counts from `arrest.ts:normalizeWorkbook` (`sourceArrestRows`, `sourceChargeRows`, `sourceOffenseRows`, and `orphanChargeRows` and `orphanOffenseRows`, the charge and offense rows whose `Booking_No` matches no arrest row; linked counts are in the coverage breakdowns, not in `audit`) and the two per-status booking counts that `acquire.ts:acquire` adds, `arrestBeatStatus` and `residentialIncomeStatus`. Beside `audit`, the agency `coverage` carries `arrestsWithNoResolvedOfficer` (bookings with no `arresting` link), `unresolvedNameCount` (distinct arresting officer names, as the source wrote them, on an officer with no TCOLE ID), `officersProfiled` (officers with an `arresting` link), and `dataQualityFindings`. The finding code `bookings_without_matching_charge_records` has `count`, `totalBookings` and `reason: unknown`. The website can state the verified count of bookings without matching charge records as a supplied-data quality issue.

Breakdowns preserve arrest counts in `by_year`, `by_month`, `by_iso_week`, `by_day_of_week`, `by_hour`, `by_arrest_beat`, `by_residential_tract`, `by_beat_status`, `by_income_status`, and `by_source_district` (uninterpreted original source codes, not assigned police beats). For offense and level there are three distinct measures: `charge_rows_by_*`, `distinct_charge_records_by_*`, and `arrests_by_*`. An arrest with several charge categories contributes once to each relevant category, so category booking counts must not be summed as if mutually exclusive.

`cells` contains joint month/arrest-beat/residential-tract/status counts and all three charge measures. Website filters can aggregate these cells. `residential_income_by_tract` supplies exact ACS median household income estimate, margin of error, estimate/MOE annotations, and `topcoded`. A topcoded 250000 value represents 250,000+, not an exact median. Income is a residential-area proxy, not personal income. All income values use the pinned 2020–2024 ACS period in 2024 inflation-adjusted dollars.

A beat is assigned from the arrest location's evidence point and official PD1/PD2 patrol polygons. The enclosing OTHER polygon is a coverage class, not a competing beat. Conflicting locations, unreliable points and unmatched locations retain explicit status and remain in overall counts. The downloaded polygons supply no historical effective dates. No home-beat concept is produced.

These aggregates support counts, charge distributions and charges per booking. Population arrest rates require separate matching population denominators. Public output excludes arrestee names, street addresses, booking identifiers and exact address points. Provenance includes source hashes, dataset/version information and documented geographic coverage.

`breakdowns.arrest_beat_boundaries` on the agency profile contains the official patrol snapshot as `{code, name, geometry}` records. Geometry is Polygon or MultiPolygon. Personnel profiles reuse their agency's boundaries with their own beat counts; boundaries are not duplicated into every personnel profile. Reacquire and transform existing inputs to produce this required map contract. The website currently displays beat maps on personnel and agency pages only; city and higher rollups remain deferred.

## Arrest records

Beside the two profile kinds, `transform.ts:transform` returns the arrest record kinds of the OpenSpec change `import-arrest-records` (design D1 to D3), built by `records.ts:arrestRecords`:

- `Arrests`: one record for each booking, named by `Booking_No`, with every `Arrest Data` field but `incident number`, `Booking_Address` and `arrest location`. A blank field is null. `arrestee_home_zip`, `arrestee_race`, `arrestee_sex` and `arrestee_age` are not set: the workbook has no such column.
- `ArrestIncidents`: one record for each `Arrest Data` row of a booking, named `<Booking_No>:incident:<n>`, where `<n>` is the row's position among the booking's rows, from 1. It holds that row's incident number, home address and arrest location, and what is placed from that row's own address and location: the home point and tract, the income status, the arrest location's point, method and quality as the audit records them, the beat and the beat status. A blank field is null; a row with no incident number, no home address or no arrest location is still a record (owner, 2026-12-26: "Keep them with each incident").
- `ArrestCharges` and `ArrestOffenses`: one record for each source row, named `<Booking_No>:charge:<n>` and `<Booking_No>:offense:<n>`, where `<n>` is the row's position among the booking's rows, from 1. Exact repeats stay separate records.
- `ArrestAgencyPersonnel`: one record for each role of a booking whose officer has a TCOLE ID, named `<Booking_No>|<agency_personnel ID>|<role>`, with the `role` and, in `source_officer_name`, the officer's name as the source wrote it (null for a booking officer, who has a badge only). One officer in three roles of a booking gives three records. An officer with no TCOLE ID gives no record. No record changes or removes a link that is loaded.
- `AgencyPersonnel`: one partial update (`metadata.action` `PATCH`, no selector) for each officer whose plain-case badge the data context returns, named by the source's own ID of the officer's `agency_personnel` row. It sets `badge_number` and no other field. The data context returns an officer only when the row's `badge_number` is empty, so a second run after `data up` emits none.
- `PoliceBeats`: one record for each patrol beat of the snapshot, named by its code. An incident names its beat by that code.
- `CensusTractHouseholdIncomes`: one record for each residential tract of an incident that has ACS income, named by its GEOID. `vintage` is `provenance.income.vintage` of `analytics-provenance.json`.
- `Agencies`: one partial update, named `irving-police-department`, that names the agency by the selector `{ name: "Irving Police Department" }`, changes no field and carries the findings about the agency in `metadata.defects`, as `sources/lib/state-authority-findings.ts` does for a licensing authority. Each finding is reported once with its count as `value`: `arrest_without_beat` (bookings none of whose incidents has a beat), `arrest_without_neighborhood_income` (bookings none of whose incidents has a tract with an income estimate), `arrest_without_district` (bookings the source gives no `District`), `arrest_officer_not_identified` (bookings with no arresting badge and no arresting name), `arrest_officer_not_matched`, `arrest_assisting_officer_not_matched`, `arrest_transporting_officer_not_matched` and `arrest_booking_officer_not_matched` (bookings that give an arresting, assisting, transporting or booking officer who has no TCOLE ID), and `arrest_without_charge_records` (bookings with no row in the `Charges` sheet; the message does not say that no charge existed). A count of zero reports no finding; the record is emitted every time, so an earlier finding is resolved (ADR 0040).

## Interface

- `intake.source.ts:source` - the `IntakeSource` for the source namespace `gov/irvingtx/arrests`: `acquire`, `transform`, and `produces` listing the arrest record kinds (`Agencies`, `AgencyPersonnel`, `PoliceBeats`, `Arrests`, `ArrestAgencyPersonnel`, `ArrestCharges`, `ArrestOffenses`, `CensusTractHouseholdIncomes`) and `ArrestProfiles` and `AgencyArrestProfiles`.
- `acquire.ts:acquire` - a `SourceAcquire` taking `{ sourceDir, env, logger }`. It verifies the private workbook and the geographic evidence, enriches and normalizes the bookings, puts the TCOLE IDs of a placed TCOLE ID file on their officers, and writes the normalized bookings, the provenance file, and a copy of the evidence into `sourceDir`.
- `transform.ts:transform` - a `SourceTransform` taking `{ paths, data, logger }`. It reads the normalized bookings and the provenance file, resolves the agency, gives every officer entry of the file to `data.linkArrestOfficers` in one call, and returns the arrest record artifacts, the `AgencyPersonnel` badge number updates, the `ArrestProfiles` and `AgencyArrestProfiles` artifacts and its row accounting.
- `arrest.ts:normalizeWorkbook` - `(arrestRows, chargeRows, offenseRows, enrichment, rowEnrichment) => { arrests, audit }`; groups the source rows by `Booking_No`, keeps each row as an incident of its booking with that row's enrichment, and counts orphan charge and offense rows. A normalized booking's `incidents` holds, for each of its rows in source order, the incident number, home address and arrest location read with `arrest.ts:clean`, and the row's enrichment. Its `officers` holds, for each role of `arrest.ts:OFFICER_ROLES`, the officer of the booking's first row as `{ badge, name, tcolePublicGuid }`, or null when the source gives none: the arresting officer from `Arr_Officer_Badge` and `Arrest_Officer_Name`; the assisting and the transporting officer from a cell written `NAME #BADGE`, where the badge is the text after the last `#` and the name the text before it (`PATTERSON,KENNETH #1167` gives `PATTERSON,KENNETH` and `1167`; `ATF-JENTRY YOST #5758 #X` gives the badge `X`); the booking officer from `booking officer`, a badge with a null name. A badge is empty and a name null when the source gives none. `tcolePublicGuid` is null until `tcole-id-file.ts:applyTcoleIdFile` sets it.
- `arrest.ts:OFFICER_ROLES`, `arrest.ts:OfficerRole`, `arrest.ts:BookingOfficer` - the four roles in the order of the columns, and one officer of a booking.
- `tcole-id-file.ts:applyTcoleIdFile` - `(arrests, csv) => number`; puts each `tcole_public_guid` of a placed TCOLE ID file on the officer of its booking and role, in place, and returns how many it put.
- `arrest.ts:SOURCE_FIELDS` - the 15 `Arrest Data` columns other than `Booking_No`, under their source names. A normalized booking's `fieldValues` holds, for each of them, every distinct value on the booking's rows in source order, read with `arrest.ts:clean`.
- `records.ts:bookingValues` - `(arrests) => Map<bookingNo, BookingValues>`; the one value of each field an arrest record stores once (every field of `SOURCE_FIELDS` but `incident number`, `Booking_Address` and `arrest location`, which an incident record holds), null for a blank.
- `records.ts:officerEntries` - `(arrests, values) => ArrestOfficerEntry[]`; every officer entry of the file, in booking order and, in a booking, in the order of `arrest.ts:OFFICER_ROLES`, with the booking's arrest date, its number of rows as `cells`, and the TCOLE ID of the placed file.
- `records.ts:arrestRecords` - `({ arrests, values, agencyId, agencyName, entries, links, badgeNumbers, beatBoundaries, incomeVintage }) => { agencies, agencyPersonnel, policeBeats, arrests, arrestAgencyPersonnel, arrestCharges, arrestIncidents, arrestOffenses, censusTractHouseholdIncomes }`; the records described under Arrest records.
- `arrest.ts:buildProfile` - `(arrests) => { coverage, breakdowns }`; the coverage counts, the breakdowns, and the `cells` described under Website data contract.
- `arrest.ts:parseNormalizedArrest` - `(value: unknown) => NormalizedArrest`.
- `arrest.ts:clean` - `(value: string | undefined) => string`; the one cleaning rule of this source: trims, and turns the exact text `NULL` into the empty string. Text in another letter case, such as `null`, is kept.
- `arrest.ts:bookingNumber` - `(row, sheet, index) => string`; the cleaned `Booking_No` of a source row, the key of a booking everywhere in this source.
- `arrest.ts:NormalizedArrest`, `arrest.ts:BookingEnrichment`, `arrest.ts:ArrestRow` - the normalized booking, its beat and income enrichment, and a raw source row.
- `enrichment.ts:enrichRows` - `(rows, evidence: GeographyEvidence) => BookingEnrichment[]`; assigns each `Arrest Data` row alone its arrest beat and its residential tract and income, each with a status, from that row's own arrest location and home address, in the order of `rows`.
- `enrichment.ts:enrichBookings` - `(rows, evidence: GeographyEvidence) => Record<bookingNo, BookingEnrichment>`; the enrichment of each booking as a whole, for the arrest profiles: that of its first row, but with no beat and `conflicting_arrest_locations` when its rows name several arrest locations, and with no tract and `conflicting_residential_addresses` when they name several home addresses.
- `enrichment.ts:parseAcsIncome` - `(rows) => Record<geoid, Income>`; parses the raw ACS B19013 responses.
- `enrichment.ts:GeographyEvidence` - `{ addressTracts, addressPoints, acsRows, beatGeojson, arrestLocationRows }`. `addressPoints` is the Census geocoder's point of each matched home address, which `acquire.ts:verifyResidentialEvidence` reads from the raw responses.
- `beats.ts:patrolBeatBoundaries` - `(input: unknown)` returning the array type inferred from `beats.ts:BeatBoundariesSchema` (no named type is declared); the PD1 and PD2 features of the polygon snapshot as `{ code, name, geometry }` records.
- `beats.ts:BeatBoundariesSchema` - the Zod schema for those records.
- `workbook.ts:readChildSheets` - `(file) => Promise<{ charges, offenses }>`; reads the Charges and Offenses sheets without trimming values.

## Invariants

- `acquire.ts:acquire` takes the workspace from `intakeWorkspace` and throws that function's errors when `INTAKE_WORKSPACE` is not an absolute path to an existing folder.
- `acquire.ts:receiptSchema` (not exported) requires a strict `acquisition-receipt.json` with five 64-character lowercase hex SHA256 values, the audit sheet name `Beat Location Audit`, header row 4, `arrestLocationAuditRows` as a non-negative integer, `arrestLocationAuditCsvConversion` as a string, and `addressPointService` as a URL.
- `acquire.ts:acquire` throws when the workbook hash differs from the receipt, when the income or arrest-location evidence names a different workbook, when the audit workbook, audit CSV, or beat polygon hash differs from its receipt, when the audit CSV row count differs from the receipt, when no raw ACS file exists, and when `income-receipt.json` is not dataset `2024/acs/acs5`, table `B19013`, vintage `ACS2024_Current`.
- `acquire.ts:verifyResidentialEvidence` (not exported) throws unless all of these hold:
  - The keys of `address-tract-map.json` are exactly the hashes of the workbook's `Booking_Address` values.
  - Each geocoder input CSV has an output CSV with the same number of rows and one row per response identity.
  - Each geocoder input row is a workbook address that has an output row, is submitted once across all input CSVs, and has the street, city, state and ZIP of the workbook address.
  - For an input row whose map entry has status `matched`, the output row is a `Match` whose tract, quality and state agree with the entry.
  - No input row has a map entry with status `pending`. An entry that is in no input CSV is not checked for `pending` here.
  - Every map entry with status `matched` is in an input CSV. An entry with another status need not be.
  - The output row of a `matched` entry gives its point as `longitude,latitude` (else `Census geocoder response has no point for a match`).
- `acquire.ts:acquire` writes nothing until every check has passed, including the beat feature checks in `beats.ts:patrolBeatBoundaries`.
- `workbook.ts:readChildSheets` throws `Missing source worksheet <name>` and `Unsupported raw source cell type` for a cell that is not empty, a string, or a number, and requires the columns `Booking_No`, `Charge`, `Charge_Literal`, `Level` on Charges and `Booking_No`, `Offense`, `Description`, `Offenses` on Offenses.
- `arrest.ts:normalizeWorkbook`:
  - It throws `Missing booking enrichment`, `Missing row enrichment`, and `conflicting booking dimension <key>` when repeated rows of one booking disagree on a date, hour, or district value.
  - It validates each arrest, charge and offense row with an inline Zod object and throws a `ZodError` for a missing column (an arrest row needs `Booking_No` and every column of `arrest.ts:SOURCE_FIELDS`), and for an empty `Booking_No` on a charge or offense row.
  - It links a charge or offense row to its booking by `arrest.ts:bookingNumber`. A row whose booking is not on the Arrest Data sheet is counted in `orphanChargeRows` or `orphanOffenseRows`, which are published in the agency `audit`.
  - A date or time that does not parse is not an error. An unparsed date gives `unknown` for year, month, ISO week and day of week; an unparsed time gives `unknown` for the hour; a blank or `NULL` district gives `unknown`.
  - It throws `gov/irvingtx/arrests: Arrest Data row <row> has a "<column>" cell with no "#": <cell>` for a cell of `assisting officers` or `transporting officers` that is not blank and has no `#`, on any row. It keeps an officer's name as the source wrote it and rewrites nothing.
- `tcole-id-file.ts:applyTcoleIdFile` throws `gov/irvingtx/arrests: arrest-officer-tcole-ids.csv row <row>: <problem>`, where the header is row 1, for a row that lacks a column, a row whose booking and role the workbook has no officer for, two rows with one booking and role, a `badge` or `name` that is not the workbook's, and a `tcole_public_guid` that is not a number. A row with an empty `tcole_public_guid` changes nothing.
- `transform.ts:transform` logs a booking whose arresting officer has no name, once for each booking, as `gov/irvingtx/arrests: booking <number> has a blank officer name; it is skipped.` (owner, 2026-12-22). Such a booking is not counted in `unresolvedNameCount` (the design's choice).
- `arrest.ts:bookingNumber` throws `gov/irvingtx/arrests: <sheet> row <row> has no Booking_No` for a `Booking_No` that is blank or `NULL`. On the Arrest Data sheet it runs before the zod check. On the Charges and Offenses sheets the inline zod check runs first, so an empty `Booking_No` there is a `ZodError`, and `bookingNumber` throws only for `NULL` or spaces. The row number is the row in the sheet, counting the header as row 1. `arrest.ts:normalizeWorkbook` and `enrichment.ts:enrichBookings` both key a booking by this value.
- `arrest.ts:parseNormalizedArrest` validates against a strict schema, so a normalized booking with an unknown key is rejected, and so is one with no `officers`.
- `arrest.ts:buildProfile` throws `Duplicate normalized booking` and `Conflicting tract income`.
- `beats.ts:BeatBoundariesSchema` rejects a repeated beat code with `Duplicate patrol beat <code>` and a ring with fewer than four positions.
- `enrichment.ts:enrichRows` assigns a row a beat, with `beatStatus` `matched`, only when all of these hold. Every other case keeps a null beat and another `beatStatus`.
  - The row's arrest location is not blank (else `missing_arrest_location`).
  - Exactly one audit row has that arrest location (else `missing_geocode_evidence` or `conflicting_geocode_evidence`).
  - The audit row's `Geocode_Quality` is `HIGH` or `MEDIUM` (else `unreliable_geocode`).
  - Exactly one PD1 or PD2 polygon contains the point, and the point is on the boundary of no PD1 or PD2 polygon (else `ambiguous_polygon_match`).
  - When no PD1 or PD2 polygon contains or borders the point, the other polygons decide the status: `other_polygon`, `outside_irving`, `ambiguous_polygon_match`, or `outside_polygon_coverage` when none contains it.
- `enrichment.ts:enrichRows` and `beats.ts:patrolBeatBoundaries` do not read a beat polygon's `IsActive` value and do not require it. `beats.ts:patrolBeatBoundaries` requires `Code`, `Name` and `BattalionC` to be strings on every feature and throws a `ZodError` otherwise; other properties are ignored. It keeps only the PD1 and PD2 features, the patrol beats; the other features of the snapshot are not published.
- `enrichment.ts:enrichRows` sets `arrestGeocode` to the latitude, longitude, method and quality of the audit row when exactly one audit row has the row's arrest location, whatever its quality; a blank value is null. It sets `homePoint` for a home address whose map entry is `matched`.
- `enrichment.ts:enrichRows` throws `Invalid arrest geocode coordinate`, `Matched residential address lacks a Census point`, `Invalid reliable arrest geocode evidence`, `Invalid beat polygon coordinate`, `Empty beat polygon`, `Residential geocode is pending`, and `Invalid matched residential tract evidence`.
- `enrichment.ts:parseAcsIncome` throws on an invalid header, row width, tract identity, or income value, and on `Conflicting ACS tract income`.
- `transform.ts:transform` throws:
  - when `data` is absent;
  - when the normalized bookings or `analytics-provenance.json` are missing (`run acquire first`);
  - with a `ZodError` when `analytics-provenance.json` fails its strict `{ beatBoundaries, provenance, audit }` schema;
  - through `records.ts:bookingValues`, before the agency is resolved or any officer is linked, when the rows of a booking disagree on a field that an arrest record stores once. The message names each such booking and field. Rows that differ in `incident number`, `Booking_Address` or `arrest location` do not stop it: each row is an incident record. No booking of the Irving workbook disagrees on another field;
  - through `records.ts:arrestRecords`, for a booking with no `Arrest_Date`, a date field that is not an ISO date, or a time field that is not a time of day (`HH:MM`, `HH:MM:SS`, or the workbook's time cell, a time on the date `1899-12-30`);
  - with a `ZodError` when a tract has income and `analytics-provenance.json` has no `provenance.income.vintage`;
  - with `Duplicate normalized booking`, through `arrest.ts:buildProfile`;
  - with `Missing patrol boundary for beat <beat>`;
  - with `gov/irvingtx/arrests: the data context has no resolveAgency.` when the data context has no `resolveAgency` method, and with `gov/irvingtx/arrests: the data context has no linkArrestOfficers.` when it has no `linkArrestOfficers` method;
  - when the data context gives another number of links than there are officer entries, and with the data context's own error for a TCOLE ID of the placed file that is not the `PUBLIC_GUID` of a person with an `agency_personnel` row at the arresting agency;
  - when the agency `Irving Police Department` does not resolve (`import the roster first`).
- `transform.ts:transform` states its row accounting with two entries:
  - `arrests-normalized.jsonl`: `read` is the number of normalized bookings parsed, and `emitted` is `totalArrests` of the agency profile. Every booking is in the agency profile, whether or not an officer is linked, so `reported` is 0 and `notSelected` is empty. A booking with no `arresting` link is in no officer profile; the agency `coverage` counts those bookings in `arrestsWithNoResolvedOfficer`.
  - `analytics-provenance.json`: one document read and emitted on the agency profile.
- `records.ts:arrestRecords` names a link by the row the data context gives it (`agencyPersonnelId`): the officer's row that started last, or the row a link of that booking and role is already loaded on. `transform.ts:transform` builds a profile on `currentAgencyPersonnelId`, the officer's row that started last.
- `transform.ts:transform` builds an officer's profile from the `arresting` links only: a booking is in the profile of the officer its arresting officer is linked to, and an assisting, transporting or booking link adds nothing to a profile.
- No file of this source compares a name, calls `resolvePersonnel`, reads a `badge_number`, a saved match or the source-name mapping (`test/architecture.test.ts`). The data context does all of it (`src/cli/transform/arrest-officers.ts`).
- Every record the transform returns is in the namespace `gov/irvingtx/arrests`. The only field it changes on a row that another source created is `badge_number`, on `agency_personnel` rows of the arresting agency.

## Side Effects

- `acquire.ts:acquire` reads `arrests.xlsx`, `arrest-officer-tcole-ids.csv` when it is there, and every file in `geography/` under `<workspace>/gov/irvingtx/arrests/source/`. `acquire.ts:verifyResidentialEvidence` reads the geocode input and output CSVs there.
- `acquire.ts:acquire` writes `<sourceDir>/evidence/arrests.xlsx`, `<sourceDir>/evidence/arrest-officer-tcole-ids.csv` when a file is placed, a copy of `geography/` at `<sourceDir>/evidence/geography`, `<sourceDir>/arrests-normalized.jsonl`, and `<sourceDir>/analytics-provenance.json`.
- `acquire.ts:acquire` makes no network call. It copies the receipt's `addressPointService` URL into the provenance.
- `workbook.ts:readChildSheets` reads the workbook file.
- `transform.ts:transform` reads the two files written by acquire, and calls `data.resolveAgency` once and `data.linkArrestOfficers` once. It writes no file. Through `data.linkArrestOfficers` the data context reads the database and the saved matches, and saves the match of each badge and name it fills as a `CallResult` of this namespace; the transform command then writes `<state>/arrest-officer-tcole-ids.csv` and `<state>/arrest-badge-report.json`. It asks no AI and makes no network call.
- `acquire.ts:acquire` and `transform.ts:transform` log counts through the injected `logger`.

## Verification

- Run: `npx vitest run test/sources/gov/irvingtx/arrests`
