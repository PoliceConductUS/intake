## ADDED Requirements

### Requirement: One arrest row per booking

Intake SHALL store one `arrest` row per distinct source booking number, with `agency_id`, `booking_number`, `arrest_date`, `arrest_time`, `source_district`, `source_row_count` and every other field the source supplies once for the booking. The row ID SHALL come from the source-name mapping with the booking number as source ID.

#### Scenario: Booking repeated on two source rows

- **WHEN** a booking appears on two `Arrest Data` rows
- **THEN** intake stores one `arrest` row with `source_row_count` 2

#### Scenario: Booking without charges

- **WHEN** a booking has no matching `Charges` row
- **THEN** its `arrest` row is stored and counted

### Requirement: One incident row per source arrest row

Intake SHALL store one `arrest_incident` row for each `Arrest Data` row of a booking, linked to the booking's `arrest` row, with `source_ordinal` as the row's position among the booking's rows in source order. Each row SHALL hold that source row's incident number, home address and arrest location together. A blank cell and the text `NULL` SHALL be stored as null, and the row SHALL still be stored.

#### Scenario: Booking with two incidents at different places

- **WHEN** a booking appears on two `Arrest Data` rows that differ in incident number, `Booking_Address` and `arrest location`
- **THEN** intake stores one `arrest` row and two `arrest_incident` rows in source order, each with its own incident number, home address and arrest location

#### Scenario: Row with no incident number

- **WHEN** an `Arrest Data` row has a blank incident number or the text `NULL`
- **THEN** its `arrest_incident` row is stored with a null `incident_number`

#### Scenario: Booking on one row

- **WHEN** a booking appears on one `Arrest Data` row
- **THEN** intake stores one `arrest` row and one `arrest_incident` row with `source_ordinal` 1

#### Scenario: Incident row ID

- **WHEN** intake stores the second `Arrest Data` row of booking 1000001
- **THEN** the row's ID comes from the source-name mapping with the source ID `1000001:incident:2`

### Requirement: Each incident is placed from its own address and location

An `arrest_incident` row SHALL hold the home point, residential tract, income status, arrest point, geocode method and quality, beat and beat status found from that row's own home address and arrest location. `arrest` SHALL NOT hold an incident number, a home address, an arrest location or a value found from them.

#### Scenario: Two incidents in different beats

- **WHEN** a booking's two `Arrest Data` rows name arrest locations in two different beats
- **THEN** each `arrest_incident` row links to the beat of its own arrest location, and the `arrest` row links to no beat

#### Scenario: One incident with no arrest location

- **WHEN** one of a booking's two `Arrest Data` rows has no arrest location
- **THEN** that `arrest_incident` row has no beat and the beat status of a missing arrest location, and the other row keeps its beat

### Requirement: Every publicly released field is imported

Intake SHALL store every field of a publicly released arrest record, including the arrestee's name, home address, home ZIP, home coordinates, residential tract, booking number, arrest location and arrest coordinates. A field the agency redacted SHALL be stored as the release shows it and SHALL NOT be filled from another file, a guess or a join. Source files and record values SHALL stay out of the repository.

#### Scenario: Workbook with booking name and address

- **WHEN** the workbook supplies a booking name and `Booking_Address`
- **THEN** the arrest row holds `arrestee_name`, and its `arrest_incident` row holds `arrestee_home_address`, as the source wrote them

#### Scenario: Redacted field

- **WHEN** the release shows a field as redacted
- **THEN** the row holds the value as released and no other input fills it

### Requirement: Website build reads only arrest counts and breakdowns

The website build SHALL read arrest data only through `site_arrest_coverage`, `site_arrest_breakdown`, `police_beat`, `census_tract_household_income`, `household_income_band` and the arrest annotations, to show the counts and breakdowns the site already shows. It SHALL NOT read or publish any other field of `arrest`, `arrest_incident`, `arrest_charge`, `arrest_offense` or `arrest_agency_personnel`. Publishing any other arrest-record field SHALL require a new OpenSpec change.

#### Scenario: Arrestee name in the database

- **WHEN** an `arrest` row holds an arrestee's name, home address and booking number
- **THEN** the website build reads none of them and no built page contains them

#### Scenario: Proposal to show booking numbers

- **WHEN** someone wants a page to show booking numbers
- **THEN** that work starts with a new OpenSpec change before any website code reads `arrest.booking_number`

### Requirement: One row per charge and offense row

Intake SHALL store one `arrest_charge` row per source charge row and one `arrest_offense` row per source offense row, each linked to its arrest, keeping exact source text. Exact repeated source rows SHALL stay separate rows. No charge SHALL be chosen as primary.

#### Scenario: Three charges with one exact repeat

- **WHEN** a booking has three charge rows and two are identical
- **THEN** intake stores three `arrest_charge` rows for that arrest

### Requirement: Resolved officers are recorded links

For each officer of a booking whose arrest record has the TCOLE ID of a person with an `agency_personnel` row at the arresting agency, intake SHALL store an `arrest_agency_personnel` row with the officer's role (`arresting`, `assisting`, `transporting` or `booking`) and the source name as written, when the source gives one. A booking MAY have several such rows.

#### Scenario: Two officers on one booking

- **WHEN** the arresting officer and the transporting officer of a booking both have a TCOLE ID
- **THEN** intake stores two `arrest_agency_personnel` rows for that arrest, one with the role `arresting` and one with the role `transporting`

### Requirement: Arrests without an identified officer are annotated

An agency with bookings that have no arresting badge and no arresting name SHALL get one annotation with code `arrest_officer_not_identified`, on the agency, holding the number of those bookings. An agency with bookings that give an arresting officer who has no TCOLE ID SHALL get one annotation with code `arrest_officer_not_matched`, on the agency, holding the number of those bookings.

#### Scenario: Name not on the roster

- **WHEN** a booking gives an arresting officer who has no TCOLE ID
- **THEN** the arrest is stored with its agency, no `arresting` `arrest_agency_personnel` row is stored for it, and the booking is counted in the agency's `arrest_officer_not_matched` annotation

#### Scenario: Booking names no officer

- **WHEN** three of an agency's bookings have no arresting badge and no arresting name
- **THEN** each arrest is stored with its agency, and the agency has one annotation with code `arrest_officer_not_identified` holding the count 3

#### Scenario: Every booking names an officer

- **WHEN** every booking of an agency gives an arresting badge or an arresting name
- **THEN** the agency has no annotation with code `arrest_officer_not_identified`

### Requirement: Arrests with no charge record are counted in one annotation on the agency

An agency with bookings that have no linked charge row SHALL get one annotation with code `arrest_without_charge_records`, on the agency, holding the number of those bookings. Its message SHALL NOT say that no charge existed. No arrest SHALL get an annotation with that code.

#### Scenario: Bookings with no charge row

- **WHEN** nine of an agency's bookings have no linked charge row
- **THEN** each arrest is stored, the agency has one annotation with code `arrest_without_charge_records` holding the count 9 and the message "No charge record is linked to 9 of this agency's arrests.", and no arrest has one

### Requirement: Arrests with no beat are counted in one annotation on the agency

An agency with arrests that have no beat recorded SHALL get one annotation with code `arrest_without_beat`, on the agency, holding the number of those arrests. An arrest has no beat recorded when none of its `arrest_incident` rows has a beat. No arrest SHALL get an annotation with that code.

#### Scenario: Arrests with no beat

- **WHEN** 40 of an agency's arrests have no beat
- **THEN** the agency has one annotation with code `arrest_without_beat` holding the count 40, and no arrest has one

### Requirement: Arrests with no district are counted in one annotation on the agency

An agency with arrests that have no district recorded SHALL get one annotation with code `arrest_without_district`, on the agency, holding the number of those arrests. An arrest has no district recorded when its `source_district` is empty. No arrest SHALL get an annotation with that code.

#### Scenario: Arrests with no district

- **WHEN** 30 of an agency's arrests have no `source_district`
- **THEN** the agency has one annotation with code `arrest_without_district` holding the count 30 and the message "No district is recorded for 30 of this agency's arrests.", and no arrest has one

### Requirement: Arrests with no neighborhood income are counted in one annotation on the agency

An agency with arrests that have no neighborhood income recorded SHALL get one annotation with code `arrest_without_neighborhood_income`, on the agency, holding the number of those arrests. An arrest has no neighborhood income recorded when none of its `arrest_incident` rows has a residential tract with an income estimate. No arrest SHALL get an annotation with that code.

#### Scenario: Arrests with no neighborhood income

- **WHEN** 25 of an agency's arrests have no residential tract or only tracts with no income estimate
- **THEN** the agency has one annotation with code `arrest_without_neighborhood_income` holding the count 25 and the message "No neighborhood income is recorded for 25 of this agency's arrests.", and no arrest has one

#### Scenario: One incident with an income estimate

- **WHEN** an arrest has one incident with no residential tract and one incident whose tract has an income estimate
- **THEN** the arrest is not counted in the annotation

### Requirement: Employee and badge numbers identify officers when supplied

`agency_personnel.employee_number` SHALL hold an agency's internal employee number, unique within the agency. `agency_personnel.badge_number` SHALL hold the assignment's current badge number only. Intake SHALL NOT store earlier badge numbers. `employee_number` SHALL be filled only from a source that maps numbers to named personnel. `badge_number` SHALL be set by such a source, by an arrest source for a plain-case badge on a row whose `badge_number` is empty, and by the owner with `cache set`.

#### Scenario: Roster arrives

- **WHEN** a roster source maps employee number 1234 and badge number 567 to a named Irving officer
- **THEN** that officer's Irving `agency_personnel` row holds `employee_number` 1234 and `badge_number` 567

#### Scenario: Duplicate number

- **WHEN** two Irving `agency_personnel` rows would hold the same employee number
- **THEN** generation fails naming both rows

### Requirement: Reference rows for beats and income

Intake SHALL store official beat polygons in `police_beat`, ACS tract income in `census_tract_household_income`, and income band labels and limits in the manual-records table `household_income_band`. The bands SHALL be the six the website showed: Under $25,000, $25,000–$49,999, $50,000–$74,999, $75,000–$99,999, $100,000–$149,999 and $150,000 or more. `arrest_incident` rows SHALL link to a beat by foreign key.

#### Scenario: Topcoded tract

- **WHEN** a tract's ACS estimate is topcoded at 250000
- **THEN** its row holds `topcoded` true

### Requirement: Views replace the arrest aggregate tables

The materialized views `site_arrest_coverage` and `site_arrest_breakdown` SHALL give every measure the dropped `arrest_profile` and `agency_arrest_profile` tables held, per agency and per `agency_personnel`. They SHALL count only arrests in `reached_record` with `published` true, and `public.refresh_site_projections(as_of)` SHALL refresh them. Agency figures SHALL come from all the agency's reached bookings and SHALL NOT be sums of officer figures.

#### Scenario: Agency total with unresolved bookings

- **WHEN** a reached agency has 100 reached bookings and 60 are linked to resolved officers
- **THEN** `site_arrest_coverage` reports 100 bookings for the agency

#### Scenario: Agency that is not reached

- **WHEN** an agency is not in `reached_record` with `published` true
- **THEN** `site_arrest_coverage` has no row for the agency or for its `agency_personnel` rows

### Requirement: Each scope has its numbers of bookings with no beat and with no income band

Each row of `site_arrest_coverage`, an agency's and an officer's, SHALL hold `arrest_without_beat_count`, the number of the scope's bookings none of whose `arrest_incident` rows has a beat, and `arrest_without_income_band_count`, the number of the scope's bookings none of whose `arrest_incident` rows has a residential tract with an income estimate in a `household_income_band`. Each SHALL count a booking once and SHALL be at most the row's `arrest_count`.

#### Scenario: Officer with arrests that have no beat

- **WHEN** an officer is the arresting officer of 640 reached bookings and 165 of them have no incident with a beat
- **THEN** the officer's row of `site_arrest_coverage` has `arrest_count` 640 and `arrest_without_beat_count` 165

#### Scenario: Booking with one incident that has a beat

- **WHEN** a reached booking has one incident with a beat and one with none
- **THEN** it is not counted in `arrest_without_beat_count`

#### Scenario: Tract with no income estimate

- **WHEN** the only residential tract of a reached booking's incidents has no income estimate
- **THEN** the booking is counted in `arrest_without_income_band_count` of its agency's row and of its arresting officer's row

### Requirement: Each scope has the source namespace of its bookings

Each row of `site_arrest_coverage`, an agency's and an officer's, SHALL hold `source_namespace`, the one source namespace of the scope's bookings: the one distinct `source_namespace` of every field in `arrest.data_source_values` over those bookings. When a scope does not have exactly one, `public.refresh_site_projections(as_of)` SHALL fail and name the scope and the namespaces. The view SHALL hold no list of namespaces and no date of the source.

#### Scenario: Agency and officer with bookings from one source

- **WHEN** every field of every reached booking of an agency has the source namespace `gov/irvingtx/arrests`
- **THEN** the agency's row and each of its officers' rows of `site_arrest_coverage` have `source_namespace` `gov/irvingtx/arrests`

#### Scenario: Agency with bookings from two sources

- **WHEN** one reached booking of an agency has the source namespace of a second source on any field
- **THEN** `public.refresh_site_projections(as_of)` fails, the message names the agency and both namespaces, and the projections stay as they were

#### Scenario: Booking with no source namespace

- **WHEN** a reached booking has a field with no source namespace, or no field in `data_source_values`
- **THEN** `public.refresh_site_projections(as_of)` fails and the message names the scope

#### Scenario: Database with no arrest

- **WHEN** the database has no reached booking
- **THEN** `public.refresh_site_projections(as_of)` succeeds and `site_arrest_coverage` has no row

### Requirement: A booking counts once in each breakdown value

`site_arrest_breakdown` SHALL have one row per scope, dimension and bucket. In a dimension whose values come from a booking's `arrest_incident` rows (arrest beat, beat status, residential tract, income band), a booking SHALL count once in each value that any of its incidents has. A booking with no value in a dimension SHALL be in no row of that dimension.

#### Scenario: Booking with incidents in two beats

- **WHEN** a reached booking has one incident in beat 52 and one in beat 23
- **THEN** `site_arrest_breakdown` counts it once in the row of each beat, and `site_arrest_coverage` counts it once in the scope's `arrest_count`

#### Scenario: Booking with two incidents in one beat

- **WHEN** a reached booking has two incidents in beat 52
- **THEN** `site_arrest_breakdown` counts it once in the row of beat 52

#### Scenario: Booking with no beat

- **WHEN** none of a reached booking's incidents has a beat
- **THEN** `site_arrest_breakdown` has it in no arrest-beat row, and no row stands for a missing beat

### Requirement: Charges are counted by their stored text

`site_arrest_breakdown` SHALL have the dimension `charge_literal`, for every scope, whose bucket is `arrest_charge.charge_literal` as stored. A booking SHALL count once in each text that its charge rows have. `charge_row_count` and `distinct_charge_record_count` SHALL count the charge rows and the distinct charge records (code, literal and level, per booking) with that text. The `charge_code` dimension SHALL stay.

#### Scenario: One text under two codes in one booking

- **WHEN** a reached booking has three charge rows with the text "SYNTHETIC CHARGE": two with one code and level, and one with another code and level
- **THEN** the `charge_literal` row of "SYNTHETIC CHARGE" counts 1 booking, 3 charge rows and 2 distinct charge records

#### Scenario: Two spellings of a text

- **WHEN** one reached booking has a charge row with the text "SYNTHETIC CHARGE" and another has one with the text "Synthetic Charge " (a space at the end)
- **THEN** `site_arrest_breakdown` has one `charge_literal` row for each text, and each bucket is the text as stored

#### Scenario: Officer who is not the arresting officer

- **WHEN** an officer is linked to a booking only as its transporting officer
- **THEN** the officer has no `charge_literal` row from that booking
