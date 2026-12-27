## ADDED Requirements

### Requirement: A link in the cache says which officer a badge names

Which officer a badge names SHALL be one entry of the source-name mapping: the namespace of the arrest source, the kind `AgencyPersonnel`, and the source name `badge:` followed by the badge as the source wrote it, mapped to the officer's `agency_personnel` record. Intake SHALL keep no other record of that fact. No command argument, source file or report SHALL hold a canonical ID or a database row ID of the officer.

#### Scenario: Link from the first derivation

- **WHEN** the first derivation gives badge 1257 to Arturo Torres
- **THEN** the source-name mapping maps `gov/irvingtx/arrests`, `AgencyPersonnel`, `badge:1257` to his Irving `agency_personnel` record

#### Scenario: Link after a reset

- **WHEN** badge 1257 is linked to Arturo Torres, and `data reset` rebuilds the database
- **THEN** the arrests with badge 1257 are linked to Arturo Torres, and no name is read for badge 1257

### Requirement: An officer of an arrest is identified by badge, TCOLE ID, employee ID, then name

For each officer an arrest record names, intake SHALL identify the officer among the officers of the arresting agency only, by the first of these that identifies an officer: the badge number; the TCOLE ID, when the source record carries one; the employee ID, when the source record carries one; the name. A later step SHALL be used only when no earlier step identifies an officer. The source SHALL have no matching rule of its own.

#### Scenario: Badge before a saved name match

- **WHEN** an arrest has badge 1257 and the name `TORRES,ARTURO`, badge 1257 is linked to Arturo Torres, and a saved name match names Arturo L Torres for that text
- **THEN** the arrest is linked to Arturo Torres, and the saved name match is unchanged

#### Scenario: Badge of one officer, name of another

- **WHEN** an arrest has a badge that is linked to officer A and the name of officer B
- **THEN** the arrest is linked to officer A, and no annotation counts it

#### Scenario: TCOLE ID in the badge list

- **WHEN** badge 1020 has no link, the badge list has the `tcole_public_guid` 1342670 for it, and that is the `PUBLIC_GUID` of one person with a row at the arresting agency
- **THEN** the arrests with badge 1020 are linked to that person, and the run saves the link for badge 1020

#### Scenario: TCOLE ID of nobody at the agency

- **WHEN** the badge list has a `tcole_public_guid` for a badge, and no person with that `PUBLIC_GUID` has a row at the arresting agency
- **THEN** the TCOLE ID identifies nobody, no link is saved, and the badge report lists the row

### Requirement: The name step is the shared name matching, unchanged

The name step SHALL be the shared name matching with its saved matches. It SHALL be used only when badge, TCOLE ID and employee ID identify nobody. An officer given by badge only SHALL NOT be linked when the badge identifies nobody. No saved name match SHALL be deleted or changed.

#### Scenario: Badge with no officer

- **WHEN** an arrest has badge 1266 and the name `DERONCEY,MATHEW`, badge 1266 has no link, and the record carries no TCOLE ID and no employee ID
- **THEN** the officer is the one the shared name matching gives for `DERONCEY,MATHEW` at that agency

#### Scenario: Badge only

- **WHEN** a booking officer is given as badge `C1245` and that badge has no link
- **THEN** no booking officer is linked for that arrest

#### Scenario: Saved name matches after a run

- **WHEN** `data transform gov/irvingtx/arrests` runs, and the source has saved name matches from earlier runs
- **THEN** every one of those saved name matches exists after the run with the same content, and the run adds a saved match only for a text that had none

### Requirement: An arrest links each officer with a role

`arrest_agency_personnel` SHALL hold one row for each officer in each role on an arrest, with `role` one of `arresting`, `assisting`, `transporting` and `booking`. The row SHALL be unique by arrest, `agency_personnel` row and role. `source_officer_name` SHALL hold the name as the source wrote it and SHALL be empty when the source gives no name. The link record SHALL be named by the booking, the `agency_personnel` row and the role.

#### Scenario: Four officers

- **WHEN** a booking has four different identified officers as arresting, assisting, transporting and booking officer
- **THEN** the arrest has four `arrest_agency_personnel` rows, one for each role

#### Scenario: One officer in three roles

- **WHEN** badge 1105 is the arresting, transporting and booking officer of a booking, and the badge is on one officer's row
- **THEN** the arrest has three `arrest_agency_personnel` rows for that officer, with the roles `arresting`, `transporting` and `booking`

#### Scenario: Booking officer has no name

- **WHEN** the booking officer of an arrest is identified by badge
- **THEN** the `booking` row has no `source_officer_name`

### Requirement: Irving's four officer columns give the four roles

For `gov/irvingtx/arrests`, `Arr_Officer_Badge` and `Arrest_Officer_Name` SHALL give the `arresting` officer, `assisting officers` the `assisting` officer, `transporting officers` the `transporting` officer, and `booking officer` the `booking` officer. In `assisting officers` and `transporting officers`, the badge SHALL be the text after the last `#` and the name the text before it.

#### Scenario: Name and badge in one cell

- **WHEN** `assisting officers` is `PATTERSON,KENNETH #1167`
- **THEN** the assisting officer is identified with the badge `1167` and the name `PATTERSON,KENNETH`

#### Scenario: Outside agent

- **WHEN** `assisting officers` is `ATF-JENTRY YOST #5758 #X`
- **THEN** the badge is `X` and the name is `ATF-JENTRY YOST #5758`

### Requirement: Acquire writes the badge list

`data acquire gov/irvingtx/arrests` SHALL write `arrest-officer-badges.csv` with one row for each badge of the arresting, assisting and transporting officers and each name beside it. The columns SHALL be `badge`, `name`, `cells`, `first_arrest_date`, `last_arrest_date`, `tcole_public_guid` and `set`. Two spellings that read as the same name SHALL be one name. It SHALL take no row from the `booking officer` column, and SHALL match nothing.

#### Scenario: Badge with two names

- **WHEN** badge 1266 has the name `DERONCEY,MATHEW` from 2020-01-01 to 2026-04-25 and the name `WAGNER,ANIBAL` in 1 cell on 2024-10-18
- **THEN** the list has two rows for badge 1266, one for each name, with its number of cells in `cells` and its first and last `Arrest_Date` in `first_arrest_date` and `last_arrest_date`

#### Scenario: Two spellings

- **WHEN** badge 1277 is written with `MALONE,KARLI` and with `MALONE, KARLI`
- **THEN** the list has one row for badge 1277

#### Scenario: Badge only on a booking officer

- **WHEN** a badge is written only in the `booking officer` column
- **THEN** the list has no row for it

### Requirement: A filled badge list is an input of acquire

When a file `arrest-officer-badges.csv` is placed with the workbook, acquire SHALL copy each `tcole_public_guid` of that file to the rows of that badge in the list it writes, with `set` `entered`. Acquire SHALL stop and name the row when a row of the placed file has a badge and name that the workbook does not have, when the rows of one badge have two different TCOLE IDs, or when a `tcole_public_guid` is not a number. With no placed file, every `tcole_public_guid` SHALL be empty.

#### Scenario: TCOLE ID entered

- **WHEN** the placed file has `tcole_public_guid` 1342670 on the row of badge 1020 and `STUMP,DAVID`
- **THEN** the list that acquire writes has `tcole_public_guid` 1342670 and `set` `entered` on that row

#### Scenario: Row that is not in the workbook

- **WHEN** the placed file has a row for badge 9999, and the workbook has no badge 9999
- **THEN** acquire stops and names that row

#### Scenario: No placed file

- **WHEN** no badge list is placed with the workbook
- **THEN** acquire writes the list with every `tcole_public_guid` and every `set` empty

### Requirement: A badge has one holder at a time

The period of a name on a badge SHALL be from the first to the last `Arrest_Date` of the cells with that badge and that name, both dates included. A name whose cells all fall inside the period of another name on that badge SHALL NOT be a holder of the badge. Every other name on the badge SHALL be a holder.

#### Scenario: Stray row inside another name's period

- **WHEN** badge 1266 has `DERONCEY,MATHEW` from 2020-01-01 to 2026-04-25 and `WAGNER,ANIBAL` on 1 row on 2024-10-18
- **THEN** `DERONCEY,MATHEW` is the one holder of badge 1266

#### Scenario: Names one after another

- **WHEN** badge 1249 has `HOPSON,SABINE` to 2022-01, `BROWN,SABINE` to 2024-12 and `FOUST,SABINE` from 2025-03
- **THEN** the badge has three holders

#### Scenario: Two names with the same period

- **WHEN** a badge has two names, each on cells of the same first and last date
- **THEN** neither name is a holder

### Requirement: A badge's officer is derived once, from the one holder of the badge

For a badge that has no link and no TCOLE ID in the badge list, the transform SHALL ask the data context for its officer. The badge SHALL get an officer only when it has exactly one holder and the holder's name is the name of exactly one officer of the agency. A badge with more than one holder SHALL get no officer, whatever its names are. A badge that gets no officer SHALL save nothing and SHALL be derived again on the next run.

#### Scenario: Stray row of another officer

- **WHEN** a badge has the name of officer A on 398 rows from 2020 to 2026 and the name of officer B on 1 row in 2023
- **THEN** officer A's name is the one holder, and the badge is derived for officer A

#### Scenario: The holder is no roster name

- **WHEN** badge 1266 has `DERONCEY,MATHEW` on 280 rows from 2020-01-01 to 2026-04-25, which is no officer's name, and `WAGNER,ANIBAL` on 1 row on 2024-10-18, which is the name of one officer
- **THEN** the one holder is `DERONCEY,MATHEW`, and badge 1266 gets no officer

#### Scenario: More than one holder, one of them a roster name

- **WHEN** badge 1249 has the holders `HOPSON,SABINE`, `BROWN,SABINE` and `FOUST,SABINE` one after another, and only `FOUST,SABINE` is the name of an officer
- **THEN** badge 1249 gets no officer

#### Scenario: Two officers in turn

- **WHEN** badge 1360 has the holder `GANNAM,ANDREW` on 1 row on 2022-06-19 and the holder `MITCHELL,JAYSON` on 361 rows from 2022-06-22, and each is the name of one officer
- **THEN** badge 1360 gets no officer

#### Scenario: No holder

- **WHEN** a badge has two names with the same period, so that neither is a holder
- **THEN** the badge gets no officer

#### Scenario: Officer added later

- **WHEN** a badge got no officer, and a later run has an officer whose name is the name of the badge's one holder
- **THEN** the later run derives the badge for that officer

### Requirement: A letter in a badge value has no meaning to intake

Intake SHALL compare a badge as the source wrote it. No rule SHALL read a letter in a badge value, and a badge value with a letter SHALL be derived, set and linked by the rules of every other badge value.

#### Scenario: Value with a letter that is not the plain case

- **WHEN** one officer's name is on badge 1209 from 2020-01-02 to 2026-04-28 and on badge C2321 in 1 cell on 2024-01-11
- **THEN** badge C2321 gets no officer, because its cell is inside the officer's period on badge 1209 and not because of the letter

#### Scenario: Value with a letter set by the owner

- **WHEN** badge R470 is linked to an officer
- **THEN** arrests with the badge `R470` link to that officer, and arrests with the badge `470` do not

### Requirement: A name on a badge is an officer's name only when first and last name are the same

In the first derivation of a badge, a name SHALL be the name of an officer only when its first name and last name are the same as the stored names of an officer of that agency, with capitals, accents and punctuation ignored, and spaces and hyphens in a last name ignored. No short name, initial or other variant of a first or last name SHALL fit.

#### Scenario: Name that is a variant

- **WHEN** badge 1020 has only the name `STUMP,DAVID`, and the agency's only officer named Stump is Kenneth D Stump
- **THEN** badge 1020 gets no officer and nothing is saved

#### Scenario: Officer of another agency

- **WHEN** the only officer with the name on a badge is at another agency
- **THEN** the badge gets no officer

### Requirement: The middle initial decides between officers with one first and last name

In the first derivation of a badge, when several officers of the agency have the first and last name of a source name, a middle initial in the source name SHALL fit the officer's middle name, and a source name with no middle name SHALL be the officer with no middle name when there is exactly one.

#### Scenario: No middle initial

- **WHEN** badge 1257 has only the name `TORRES,ARTURO`, and the agency has Arturo Torres and Arturo L Torres
- **THEN** badge 1257 is derived for Arturo Torres

#### Scenario: Middle initial

- **WHEN** badge 1268 has only the name `TORRES,ARTURO L`, and the agency has Arturo Torres and Arturo L Torres
- **THEN** badge 1268 is derived for Arturo L Torres

### Requirement: A derived link is saved once and replaces nothing

A badge that the first derivation gives an officer SHALL get its link in that run. A badge SHALL be derived only when it has no link, and only for an officer who has no linked badge. After a badge has a link, intake SHALL read no name to decide whose badge it is.

#### Scenario: Officer already has a linked badge

- **WHEN** the owner has linked badge 1300 to an officer, and the first derivation gives that officer badge 1209
- **THEN** badge 1209 gets no link, and badge 1300 stays linked to the officer

#### Scenario: Later run

- **WHEN** badge 1257 is linked to Arturo Torres, and a later run has another officer whose name fits the names on the badge
- **THEN** the later run derives nothing for badge 1257 and links its arrests to Arturo Torres

### Requirement: The badge on the officer's row is written from the link

On every run, for each linked badge, the source SHALL emit a partial update of the linked `agency_personnel` row that sets `badge_number` to the badge and no other field. No step SHALL read `badge_number` to identify an officer.

#### Scenario: Linked badge

- **WHEN** badge 1257 is linked to Arturo Torres
- **THEN** the source emits one partial update that sets `badge_number` 1257 on his row, in that run and in every later run

#### Scenario: The column links nothing

- **WHEN** an officer's row holds `badge_number` 1300, and badge 1300 has no link
- **THEN** an arrest with badge 1300 is not linked by the badge

### Requirement: An officer seen with several badges gets at most one

When one officer is the one holder of several badges, a badge whose cells for that officer all fall inside the officer's period on another badge SHALL NOT be derived. When more than one badge is left, none SHALL be derived.

#### Scenario: Stray cell on another badge

- **WHEN** one officer is the one holder of badge 1209 from 2020-01-02 to 2026-04-28 and of badge C2321 in 1 cell on 2024-01-11
- **THEN** badge 1209 is derived for that officer and badge C2321 is not

#### Scenario: Two badges that overlap in part

- **WHEN** one officer is the one holder of badge 470 from 2020-07-26 to 2023-02-15 and of badge R470 from 2021-12-02 to 2025-08-01
- **THEN** no badge is derived for that officer

### Requirement: The owner links a badge by the officer's TCOLE source ID

`cache alias <namespace> <kind> <new-source-id> <existing-source-id> --existing-namespace <other-namespace> --evidence "..."` SHALL map the new source name in `<namespace>` to the record that the existing source ID names in `<other-namespace>`. Without the option, the existing source ID SHALL be read in `<namespace>`. This change SHALL add no cache command and no other cache option.

#### Scenario: Badge added

- **WHEN** the owner runs `cache alias gov/irvingtx/arrests AgencyPersonnel 'badge:1020' '<TCOLE source ID of Kenneth D Stump's Irving row>' --existing-namespace gov/texas/tcole --evidence "..."`, then transform, generate and `data up` of `gov/irvingtx/arrests`
- **THEN** the arrests with badge 1020 are linked to him, and his row holds `badge_number` 1020

#### Scenario: Unknown TCOLE source ID

- **WHEN** the existing source ID has no mapping in `gov/texas/tcole`
- **THEN** the command fails with "Existing source mapping is missing", and no link is written

### Requirement: Officers that are not matched are counted in annotations on the agency

For each role, an agency SHALL get one annotation holding the number of its bookings that give an officer in that role whom no step identifies. The codes SHALL be `arrest_officer_not_matched` for the arresting officer, `arrest_assisting_officer_not_matched`, `arrest_transporting_officer_not_matched` and `arrest_booking_officer_not_matched`. No arrest and no officer SHALL get an annotation with these codes. A count of zero SHALL give no annotation.

#### Scenario: Transporting officer of another agency

- **WHEN** `transporting officers` is `AGENT MILLER #X` on a booking, and no step identifies an officer
- **THEN** the booking is counted in the agency's `arrest_transporting_officer_not_matched` annotation, with the message "The records for 3,557 of this agency's arrests name a transporting officer who is not matched to an officer on this agency's roster." when the count is 3,557

#### Scenario: Assisting officer who is not matched

- **WHEN** 1,448 bookings of an agency give an assisting officer whom no step identifies
- **THEN** the agency has one `arrest_assisting_officer_not_matched` annotation with the message "The records for 1,448 of this agency's arrests name an assisting officer who is not matched to an officer on this agency's roster."

#### Scenario: Booking officer who is not matched

- **WHEN** the booking officer is `C1245` on a booking, that badge has no link, and 11,307 bookings of the agency give a booking officer whom no step identifies
- **THEN** the agency has one `arrest_booking_officer_not_matched` annotation with the message "The records for 11,307 of this agency's arrests name a booking officer who is not matched to an officer on this agency's roster."

#### Scenario: No assisting officer

- **WHEN** a booking has no value in `assisting officers`
- **THEN** it is not counted in `arrest_assisting_officer_not_matched`

#### Scenario: Every officer matched

- **WHEN** every officer of every role of an agency's arrests is identified
- **THEN** the agency has none of these annotations

### Requirement: Badge numbers with no officer are counted in an annotation on the agency

An agency SHALL get one annotation with code `arrest_badge_without_officer` holding the number of badge numbers, in any of the four officer columns, that have no link. No arrest and no officer SHALL get an annotation with this code. A count of zero SHALL give no annotation.

#### Scenario: Badges with no officer

- **WHEN** 159 badge numbers of an agency's arrest records have no link
- **THEN** the agency has one `arrest_badge_without_officer` annotation with the count 159 and the message "159 badge numbers in this agency's arrest records are not linked to an officer."

#### Scenario: Every badge has an officer

- **WHEN** every badge of an agency's arrest records has a link
- **THEN** the agency has no `arrest_badge_without_officer` annotation

### Requirement: The badge report

`data transform gov/irvingtx/arrests` SHALL write a report to the source's state folder with every badge, its names with their numbers of cells and periods, which names are holders, and whether it has a link from an earlier run, by derivation in this run, from a TCOLE ID of the badge list in this run, or not. For a badge with no officer, it SHALL say how many of its names are the name of one officer, of several, or of none. The report SHALL name an officer only by the source's own ID.

#### Scenario: Badge to set

- **WHEN** badge 1020 has no officer and its one name is no officer's name
- **THEN** the report lists badge 1020 with the name `STUMP,DAVID`, its cells, and one name that is no officer's

### Requirement: The badge report lists what needs the owner

The badge report SHALL list every row of the badge list whose TCOLE ID names nobody with a row at the agency, every officer who is the one holder of more than one badge, for each role the cells that no step identified, and every pair of a badge and a name where the badge is one officer's and the name is another's.

#### Scenario: Officer with two badges

- **WHEN** one officer is the one holder of badges 1209 and C2321
- **THEN** the report lists that officer with both badges and the cells of each

#### Scenario: Cell that no step identified

- **WHEN** `transporting officers` is `AGENT MILLER #X` on 2 bookings and no step identifies an officer
- **THEN** the report lists `AGENT MILLER #X` under the role `transporting` with 2 bookings

### Requirement: The badge report lists the cases that wait for Irving PD

On every run, the badge report SHALL hold a list of the cases that the file does not settle, each with its kind, its badge, its names, and their numbers of cells and periods. A badge that has a link SHALL NOT be on the list as a badge with more than one holder or as a badge whose one holder is no officer's name.

#### Scenario: Badge the owner has linked

- **WHEN** the owner has linked badge 1020 to an officer, and badge 1020 has only the name `STUMP,DAVID`
- **THEN** the next run's list does not have badge 1020

#### Scenario: The list is made again

- **WHEN** `data transform gov/irvingtx/arrests` runs twice on the same acquired file and the same database
- **THEN** both runs write the same list

### Requirement: The kinds of cases on the list for Irving PD

The kinds of cases on the list SHALL be: a badge with more than one holder; a badge whose one holder is no officer's name; an officer who is the one holder of more than one badge; a name on a badge inside another name's period; a badge value that starts with a letter; a badge value only in the `booking officer` column that no officer has.

#### Scenario: Badge with more than one holder

- **WHEN** badge 1249 has the holders `HOPSON,SABINE`, `BROWN,SABINE` and `FOUST,SABINE`
- **THEN** the list has badge 1249 as a badge with more than one holder, with the three names, their cells and their periods

#### Scenario: Officer with two badges

- **WHEN** one officer is the one holder of badge 470 from 2020-07-26 to 2023-02-15 and of badge R470 from 2021-12-02 to 2025-08-01
- **THEN** the list has that officer with both badges, and has R470 as a badge value that starts with a letter

### Requirement: The transform writes the badge list with the TCOLE IDs

`data transform gov/irvingtx/arrests` SHALL write `arrest-officer-badges.csv` to the source's state folder, with the rows of the acquired badge list. For every linked badge, `tcole_public_guid` SHALL hold the TCOLE `PUBLIC_GUID` of its officer, and `set` SHALL be `derived` when intake made the link from the names and `entered` when a person named the officer. The file SHALL be a valid input of acquire as written.

#### Scenario: Derived badge

- **WHEN** badge 1257 is linked to Arturo Torres by the first derivation
- **THEN** the rows of badge 1257 have `tcole_public_guid` 1609464 and `set` `derived`

#### Scenario: Badge that waits

- **WHEN** badge 1266 has no link
- **THEN** the rows of badge 1266 have an empty `tcole_public_guid` and an empty `set`

### Requirement: The cache decides when the badge list and the cache disagree

The badge list SHALL never change a link. When a badge has a link and the badge list has the TCOLE ID of another officer for it, the transform SHALL stop and name the badge and both TCOLE IDs.

#### Scenario: Same officer

- **WHEN** badge 1257 is linked to Arturo Torres, and the badge list has `tcole_public_guid` 1609464 for badge 1257
- **THEN** the transform runs, and the link does not change

#### Scenario: Another officer

- **WHEN** badge 1257 is linked to Arturo Torres, and the badge list has `tcole_public_guid` 1551153 for badge 1257
- **THEN** the transform stops and names badge 1257, 1551153 and 1609464, and the link does not change

### Requirement: The arrest source changes only its own records and the badge on the agency's officers

Every record that `data transform gov/irvingtx/arrests` emits SHALL be in the namespace `gov/irvingtx/arrests`. On a row that another source created, the source SHALL change only `agency_personnel.badge_number`, and only on rows of the arresting agency. It SHALL create no `personnel` row and no `agency_personnel` row.

#### Scenario: Officer of another agency

- **WHEN** `data transform gov/irvingtx/arrests` and `data generate gov/irvingtx/arrests` run
- **THEN** the recorded changes hold no change to an `agency_personnel` row of another agency

#### Scenario: Other fields of an officer's row

- **WHEN** badge 1257 is linked to Arturo Torres, and the run emits the partial update of his row
- **THEN** the recorded change sets `badge_number` and changes no other field of the row

### Requirement: Arrest counts for an officer count arresting links

The arrest views SHALL count, for an `agency_personnel` row, only the arrests linked to it with the role `arresting`.

#### Scenario: Transporting officer only

- **WHEN** an officer is linked to an arrest only with the role `transporting`
- **THEN** `site_arrest_coverage` does not count that arrest for the officer
