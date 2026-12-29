## ADDED Requirements

### Requirement: An officer of an arrest is linked by the TCOLE ID on the arrest record

Each officer an arrest record names SHALL have an optional TCOLE ID, the officer's TCOLE `PUBLIC_GUID`. Intake SHALL link the officer when the TCOLE ID is present, and only then, to the `agency_personnel` row at the arresting agency of the person with that `PUBLIC_GUID`. When that person has several rows at the agency, the link SHALL be to the row that started last.

#### Scenario: TCOLE ID present

- **WHEN** the arresting officer of a booking has the TCOLE ID 1609464, and that is the `PUBLIC_GUID` of Arturo Torres, who has a row at Irving PD
- **THEN** the arrest is linked to his Irving `agency_personnel` row with the role `arresting`

#### Scenario: No TCOLE ID

- **WHEN** the booking officer of a booking is `C1245` and has no TCOLE ID
- **THEN** no booking officer is linked for that arrest

#### Scenario: The badge number column links nothing

- **WHEN** an officer's row holds `badge_number` 1300, and an arrest has an officer with the badge `1300` and no TCOLE ID
- **THEN** the arrest is not linked to that officer

### Requirement: No badge, name or employee number links an arrest

No badge, name or employee number SHALL link an arrest to an officer. The arrest source SHALL NOT call the shared name matching and SHALL have no matching rule of its own.

#### Scenario: Badge of one officer, name of nobody, no TCOLE ID

- **WHEN** an arresting officer has a plain-case badge of one officer and a name that names nobody, and so has no TCOLE ID
- **THEN** the arrest is not linked to the officer of the badge

### Requirement: A TCOLE ID that names nobody at the agency stops the transform

When the TCOLE ID file gives an officer entry a TCOLE ID that is not the `PUBLIC_GUID` of a person with an `agency_personnel` row at the arresting agency, `data transform gov/irvingtx/arrests` SHALL stop before it writes anything and SHALL name the booking, the role and the TCOLE ID.

#### Scenario: Unknown TCOLE ID

- **WHEN** the placed file has `tcole_public_guid` 9999999 for the arresting officer of booking 2000002, and no person at Irving PD has that `PUBLIC_GUID`
- **THEN** the transform stops and names booking 2000002, the role `arresting` and 9999999, and links nothing

### Requirement: An arrest links each officer with a role

`arrest_agency_personnel` SHALL hold one row for each officer in each role on an arrest, with `role` one of `arresting`, `assisting`, `transporting` and `booking`. The row SHALL be unique by arrest, `agency_personnel` row and role. `source_officer_name` SHALL hold the name as the source wrote it and SHALL be empty when the source gives no name. The link record SHALL be named by the booking, the `agency_personnel` row and the role.

#### Scenario: Four officers

- **WHEN** a booking has four different officers with a TCOLE ID as arresting, assisting, transporting and booking officer
- **THEN** the arrest has four `arrest_agency_personnel` rows, one for each role

#### Scenario: One officer in three roles

- **WHEN** one officer's TCOLE ID is on the arresting, transporting and booking officer of a booking
- **THEN** the arrest has three `arrest_agency_personnel` rows for that officer, with the roles `arresting`, `transporting` and `booking`

#### Scenario: Booking officer has no name

- **WHEN** the booking officer of an arrest is linked
- **THEN** the `booking` row has no `source_officer_name`

### Requirement: Irving's four officer columns give the four roles

For `gov/irvingtx/arrests`, `Arr_Officer_Badge` and `Arrest_Officer_Name` SHALL give the `arresting` officer, `assisting officers` the `assisting` officer, `transporting officers` the `transporting` officer, and `booking officer` the `booking` officer. In `assisting officers` and `transporting officers`, the badge SHALL be the text after the last `#` and the name the text before it.

#### Scenario: Name and badge in one cell

- **WHEN** `assisting officers` is `PATTERSON,KENNETH #1167`
- **THEN** the assisting officer has the badge `1167` and the name `PATTERSON,KENNETH`

#### Scenario: Outside agent

- **WHEN** `assisting officers` is `ATF-JENTRY YOST #5758 #X`
- **THEN** the badge is `X` and the name is `ATF-JENTRY YOST #5758`

### Requirement: The TCOLE ID file is an input of acquire

When a file `arrest-officer-tcole-ids.csv` is placed with the workbook, `data acquire gov/irvingtx/arrests` SHALL put each `tcole_public_guid` of that file on the officer of that booking and role. The columns SHALL be `booking_no`, `role`, `badge`, `name`, `tcole_public_guid` and `filled_by`. With no placed file, no officer SHALL have a TCOLE ID after acquire. Acquire SHALL match nothing and SHALL NOT change the workbook.

#### Scenario: TCOLE ID entered

- **WHEN** the placed file has `tcole_public_guid` 1342670 on the row of a booking with the role `arresting`, the badge `1020` and the name `STUMP,DAVID`
- **THEN** the arresting officer of that booking has the TCOLE ID 1342670 after acquire

#### Scenario: No placed file

- **WHEN** no TCOLE ID file is placed with the workbook
- **THEN** acquire gives no officer a TCOLE ID

### Requirement: Acquire stops on a TCOLE ID file that does not fit the workbook

Acquire SHALL stop and name the row when a row of the placed TCOLE ID file has a booking and role that the workbook does not have, when two rows have the same booking and role, when the `badge` or `name` of a row is not the workbook's, or when a `tcole_public_guid` is not a number.

#### Scenario: Row that is not in the workbook

- **WHEN** the placed file has a row for booking 9999999, and the workbook has no booking 9999999
- **THEN** acquire stops and names that row

#### Scenario: TCOLE ID that is not a number

- **WHEN** a row of the placed file has `tcole_public_guid` `Stump`
- **THEN** acquire stops and names that row

### Requirement: A badge has one holder at a time

The period of a name on a badge SHALL be from the first to the last `Arrest_Date` of the cells with that badge and that name, both dates included. A name whose cells all fall inside the period of another name on that badge SHALL NOT be a holder of the badge. Every other name on the badge SHALL be a holder. Two spellings that read as the same name SHALL be one name.

#### Scenario: Stray row inside another name's period

- **WHEN** badge 1266 has `DERONCEY,MATHEW` from 2020-01-01 to 2026-04-25 and `WAGNER,ANIBAL` on 1 row on 2024-10-18
- **THEN** `DERONCEY,MATHEW` is the one holder of badge 1266

#### Scenario: Names one after another

- **WHEN** badge 1249 has `HOPSON,SABINE` to 2022-01, `BROWN,SABINE` to 2024-12 and `FOUST,SABINE` from 2025-03
- **THEN** the badge has three holders

#### Scenario: Two names with the same period

- **WHEN** a badge has two names, each on cells of the same first and last date
- **THEN** neither name is a holder

#### Scenario: Two spellings

- **WHEN** a badge is written with `LOPEZ,ROBERTO JR.` and with `LOPEZ,ROBERTO JR`
- **THEN** the badge has one name

### Requirement: The plain case of a badge

A badge SHALL be a plain-case badge of an officer only when it has exactly one holder, the holder's name is the name of exactly one officer of the agency, and that officer is the one holder of no other badge, where a badge whose cells for that officer all fall inside the officer's period on another badge does not count. When more than one badge is left for an officer, none SHALL be a plain-case badge. Intake SHALL work this out on every run and SHALL save no record that says whose a badge is.

#### Scenario: Stray row of another officer

- **WHEN** a badge has the name of officer A on 398 rows from 2020 to 2026 and the name of officer B on 1 row in 2023, and officer A is the holder of no other badge
- **THEN** the badge is a plain-case badge of officer A

#### Scenario: The holder is no roster name

- **WHEN** badge 1266 has the one holder `DERONCEY,MATHEW`, which is no officer's name
- **THEN** badge 1266 is not a plain-case badge

#### Scenario: More than one holder

- **WHEN** badge 1249 has the holders `HOPSON,SABINE`, `BROWN,SABINE` and `FOUST,SABINE`, and only `FOUST,SABINE` is the name of an officer
- **THEN** badge 1249 is not a plain-case badge

#### Scenario: Stray cell on another badge

- **WHEN** one officer is the one holder of badge 1209 from 2020-01-02 to 2026-04-28 and of badge C2321 in 1 cell on 2024-01-11
- **THEN** badge 1209 is a plain-case badge of that officer and badge C2321 is not

#### Scenario: Two badges that overlap in part

- **WHEN** one officer is the one holder of badge 470 from 2020-07-26 to 2023-02-15 and of badge R470 from 2021-12-02 to 2025-08-01
- **THEN** neither badge is a plain-case badge

### Requirement: A letter in a badge value has no meaning to intake

Intake SHALL compare a badge as the source wrote it. No rule SHALL read a letter in a badge value.

#### Scenario: Value with a letter that is not the plain case

- **WHEN** one officer's name is on badge 1209 from 2020-01-02 to 2026-04-28 and on badge C2321 in 1 cell on 2024-01-11
- **THEN** badge C2321 is not a plain-case badge, because its cell is inside the officer's period on badge 1209 and not because of the letter

### Requirement: A name is an officer's name only when first and last name are the same

A name SHALL be the name of an officer only when its first name and last name are the same as the stored names of an officer of that agency, with capitals, accents and punctuation ignored, and spaces and hyphens in a last name ignored. No short name, initial or other variant of a first or last name SHALL fit. Only officers of the arresting agency SHALL be compared.

#### Scenario: Name that is a variant

- **WHEN** the name is `STUMP,DAVID`, and the agency's only officer named Stump is Kenneth D Stump
- **THEN** the name is no officer's name

#### Scenario: Officer of another agency

- **WHEN** the only officer with the name is at another agency
- **THEN** the name is no officer's name

### Requirement: The middle initial decides between officers with one first and last name

When several officers of the agency have the first and last name of a source name, a middle initial in the source name SHALL fit the officer's middle name, and a source name with no middle name SHALL be the officer with no middle name when there is exactly one.

#### Scenario: No middle initial

- **WHEN** the name is `TORRES,ARTURO`, and the agency has Arturo Torres and Arturo L Torres
- **THEN** the name is the name of Arturo Torres

#### Scenario: Middle initial

- **WHEN** the name is `TORRES,ARTURO L`, and the agency has Arturo Torres and Arturo L Torres
- **THEN** the name is the name of Arturo L Torres

### Requirement: Intake fills the TCOLE ID of an officer when the badge or the name names one officer

On every run, for each officer of a booking that has no TCOLE ID from the TCOLE ID file, intake SHALL fill the TCOLE ID when the badge, the name, or both name one officer of the arresting agency. The badge names an officer when it is a plain-case badge of that officer. The name names an officer when it is the name of exactly one officer. The source SHALL NOT make this decision itself.

#### Scenario: Badge and name agree

- **WHEN** an officer has the badge 1257, a plain-case badge of Arturo Torres, and the name `TORRES,ARTURO`
- **THEN** the TCOLE ID is 1609464, filled by badge and name

#### Scenario: Badge alone

- **WHEN** a booking officer has the badge 1105, a plain-case badge of one officer, and no name
- **THEN** the TCOLE ID is that officer's, filled by badge alone

#### Scenario: Name alone

- **WHEN** an officer has the badge 1249, which is not a plain-case badge, and the name `FOUST,SABINE`, which is the name of exactly one officer
- **THEN** the TCOLE ID is that officer's, filled by name alone

#### Scenario: Neither names an officer

- **WHEN** an officer has the badge 1020 and the name `STUMP,DAVID`, the badge is not a plain-case badge, and the name names nobody
- **THEN** the TCOLE ID stays empty

### Requirement: A saved name match of an earlier run can name the officer

When a name is not the name of exactly one officer, and an earlier run of the shared name matching saved a match for that name at the agency, the name SHALL name the officer of that saved match. A saved name match SHALL NOT be read for a name that is the name of exactly one officer, also when the badge of the entry is another officer's.

#### Scenario: Saved name match

- **WHEN** an officer has the badge 1244, which is not a plain-case badge, and the name `WEINSCHREIDER,JOSH`, which is no officer's name letter for letter, and an earlier run saved a name match of that name to Joshua G Weinschreider
- **THEN** the TCOLE ID is Joshua G Weinschreider's, filled by a saved name match

#### Scenario: Saved name match against the exact name

- **WHEN** an officer has the badge 1257 and the name `TORRES,ARTURO`, and an earlier run saved a name match of that name to Arturo L Torres
- **THEN** the TCOLE ID is Arturo Torres's, and the saved name match is not read for the entry and is unchanged

#### Scenario: Saved name match against the exact name, with another officer's badge

- **WHEN** an officer has a plain-case badge of a third officer and the name `TORRES,ARTURO`, and an earlier run saved a name match of that name to Arturo L Torres
- **THEN** the TCOLE ID is Arturo Torres's, filled by name alone, and the saved name match is not read for the entry

### Requirement: A name that names an officer fills the entry when the badge is another officer's

When the badge names one officer and the name names another, the TCOLE ID SHALL be the named officer's: the officer of the exact name, filled by name alone, or, when the name is no officer's name by the exact-name rule, the officer of the saved name match, filled by a saved name match. The entry SHALL be on the list for Irving PD. The entry SHALL NOT set the badge as the named officer's `badge_number`.

#### Scenario: Badge of one officer, name of another

- **WHEN** an officer has the badge 1198, a plain-case badge of one officer, and the name `KENNEMUR,JERROD`, which is the name of exactly one other officer
- **THEN** the TCOLE ID is Jerrod T Kennemur's, filled by name alone, the entry is on the list for Irving PD, and badge 1198 is not set on his row

#### Scenario: Badge of one officer, saved name match of another

- **WHEN** an officer has the badge 1262, a plain-case badge of one officer, and the name `GUTIERREZ,MONA`, which is no officer's name letter for letter, and an earlier run saved a name match of that name to Ramona Gutierrez
- **THEN** the TCOLE ID is Ramona Gutierrez's, filled by a saved name match, and the entry is on the list for Irving PD

### Requirement: A badge that names an officer fills nothing when the name is nobody's

When the badge names an officer and the name is written and names nobody, the TCOLE ID SHALL stay empty.

#### Scenario: Plain-case badge with a name that is nobody's

- **WHEN** an officer has the badge 1151, a plain-case badge of one officer, and the name `MEHDI`, which names nobody
- **THEN** the TCOLE ID stays empty

### Requirement: A filled match is saved once and never moves

When intake fills the TCOLE ID of an officer, it SHALL save the match in the source's saved matches, keyed by the arresting agency, the badge as the source wrote it and the name as the source wrote it, with the officer's `agency_personnel` row as the value. A later run SHALL use the saved match for an officer with that badge and name and SHALL work nothing out again. `data reset` SHALL keep the saved matches.

#### Scenario: Later run

- **WHEN** a run saved the match of badge 1257 and `TORRES,ARTURO` to Arturo Torres, and a later run has another officer whose name fits
- **THEN** the later run fills the TCOLE ID of Arturo Torres for every officer with that badge and name

#### Scenario: After a reset

- **WHEN** a run saved the match of badge 1257 and `TORRES,ARTURO`, and `data reset` rebuilds the database
- **THEN** the arrests with that badge and name are linked to Arturo Torres from the saved match

### Requirement: Only matches are saved, and no saved match is changed

An officer who gets no TCOLE ID SHALL save nothing and SHALL be tried again on the next run. No saved match of an earlier run SHALL be deleted or changed.

#### Scenario: Officer added later

- **WHEN** an officer entry got no TCOLE ID, and a later run has an officer whose name is the entry's name and no other
- **THEN** the later run fills the TCOLE ID

#### Scenario: Saved matches after a run

- **WHEN** `data transform gov/irvingtx/arrests` runs, and the source has saved matches from earlier runs
- **THEN** every one of those saved matches exists after the run with the same content

### Requirement: The TCOLE ID from the file is the one that links

For an officer that has a TCOLE ID from the TCOLE ID file, intake SHALL link by that TCOLE ID and SHALL read no saved match. When that TCOLE ID is another officer's than the saved match of the officer's badge and name, the run SHALL go on, SHALL leave the saved match unchanged, and SHALL list the entry with both officers in the badge report.

#### Scenario: The file names another officer than the saved match, and no link is loaded

- **WHEN** a run saved the match of badge 1257 and `TORRES,ARTURO` to Arturo Torres, no link of that booking is loaded, and the placed file has `tcole_public_guid` 1551153 for the arresting officer of one booking with that badge and name
- **THEN** that arrest gets one `arresting` link, to Arturo L Torres, the saved match is unchanged, and the badge report lists the booking with both officers

### Requirement: A loaded link is not moved or removed

Intake SHALL NOT change or remove a link that is loaded. When the TCOLE ID of a booking and role names another officer than the loaded link of that booking and role, the run SHALL go on and SHALL emit the link of the run's officer beside the loaded one. When a booking and role has a loaded link and no TCOLE ID in the run, the run SHALL go on and SHALL leave the loaded link. The badge report SHALL list each such booking and role with the loaded officer and the run's officer.

#### Scenario: TCOLE ID changed after the link was loaded

- **WHEN** the `arresting` link of a booking is loaded for Arturo Torres, and the placed file of a later run has `tcole_public_guid` 1551153 for the arresting officer of that booking
- **THEN** the arrest has an `arresting` link to Arturo Torres and an `arresting` link to Arturo L Torres, and the badge report lists the booking and the role `arresting` with both officers

#### Scenario: TCOLE ID emptied after the link was loaded

- **WHEN** the `arresting` link of a booking is loaded, and in a later run the arresting officer of that booking has no TCOLE ID
- **THEN** the loaded link stays, and the badge report lists the booking and the role `arresting` with the loaded officer

#### Scenario: Nothing loaded

- **WHEN** the agency has no loaded arrest
- **THEN** the badge report lists no such booking and role

### Requirement: A loaded link stays on its row when the person gets a later row

When a link of a booking and role is loaded on an `agency_personnel` row of the person the run links, the run's link SHALL be that row, also when the person has a row that started later, so the arrest gets no second link to that person.

#### Scenario: The person got a later row after the link was loaded

- **WHEN** the `arresting` link of a booking is loaded on a person's `agency_personnel` row, a later roster import adds a row of that person at the agency with a later start, and a run links the arresting officer of that booking and of a new booking to that person
- **THEN** the link record of the loaded booking has the name it was loaded under and the arrest has one `arresting` link to the person, the new booking is linked on the row that started last, and the badge report does not list the loaded booking

### Requirement: The transform writes the TCOLE ID file

`data transform gov/irvingtx/arrests` SHALL write `arrest-officer-tcole-ids.csv` to the source's state folder, with one row for each officer of each booking: `booking_no`, `role`, `badge`, `name`, the `tcole_public_guid` the officer was linked with, and in `filled_by` one of `file`, `badge and name`, `badge alone`, `name alone`, `saved name match`, or empty when the officer has no TCOLE ID. The file SHALL be a valid input of acquire as written.

#### Scenario: Filled officer

- **WHEN** the arresting officer of a booking has badge 1257 and `TORRES,ARTURO` and is filled by badge and name
- **THEN** the row of that booking and the role `arresting` has `tcole_public_guid` 1609464 and `filled_by` `badge and name`

#### Scenario: Officer with no TCOLE ID

- **WHEN** the arresting officer of a booking has badge 1020 and `STUMP,DAVID` and no TCOLE ID
- **THEN** the row has an empty `tcole_public_guid` and an empty `filled_by`

#### Scenario: TCOLE ID from the placed file

- **WHEN** the placed file gave the arresting officer of a booking the TCOLE ID 1342670
- **THEN** the row has `tcole_public_guid` 1342670 and `filled_by` `file`

### Requirement: The source sets the badge number of a plain-case badge on an empty row only

For each plain-case badge whose officer's `agency_personnel` row at the agency has an empty `badge_number`, the source SHALL emit a partial update of that row that sets `badge_number` to the badge and no other field. For a row whose `badge_number` has a value, the source SHALL emit no update. No step SHALL read `badge_number` to link an arrest.

#### Scenario: Empty badge number

- **WHEN** badge 1257 is a plain-case badge of Arturo Torres, and his row has no `badge_number`
- **THEN** the source emits one partial update that sets `badge_number` 1257 on his row

#### Scenario: Badge number set by the owner

- **WHEN** badge 1257 is a plain-case badge of Arturo Torres, and the owner has set `badge_number` 1300 on his row with `cache set gov/texas/tcole AgencyPersonnel ... badge_number 1300`
- **THEN** the source emits no update for his row, his row keeps 1300, and the badge report lists him with 1300 and 1257

#### Scenario: Second run

- **WHEN** a run set `badge_number` 1257 on a row, and the source runs again
- **THEN** the source emits no update for that row

### Requirement: The arrest source changes only its own records and the badge number on the agency's officers

Every record that `data transform gov/irvingtx/arrests` emits SHALL be in the namespace `gov/irvingtx/arrests`. On a row that another source created, the source SHALL change only `agency_personnel.badge_number`, and only on rows of the arresting agency. It SHALL create no `personnel` row and no `agency_personnel` row. This change SHALL add no cache command and no option of a cache command.

#### Scenario: Officer of another agency

- **WHEN** `data transform gov/irvingtx/arrests` and `data generate gov/irvingtx/arrests` run
- **THEN** the recorded changes hold no change to an `agency_personnel` row of another agency

#### Scenario: Other fields of an officer's row

- **WHEN** the run emits the partial update of Arturo Torres's row
- **THEN** the recorded change sets `badge_number`, records its source under the `badge_number` key of the row's `data_source_values`, and changes no other field of the row and no other key of `data_source_values`

### Requirement: Officers with no TCOLE ID are counted in annotations on the agency

For each role, an agency SHALL get one annotation holding the number of its bookings that give an officer in that role who has no TCOLE ID. The codes SHALL be `arrest_officer_not_matched` for the arresting officer, `arrest_assisting_officer_not_matched`, `arrest_transporting_officer_not_matched` and `arrest_booking_officer_not_matched`. No arrest and no officer SHALL get an annotation with these codes. A count of zero SHALL give no annotation.

#### Scenario: Transporting officer of another agency

- **WHEN** `transporting officers` is `AGENT MILLER #X` on a booking, and the officer has no TCOLE ID
- **THEN** the booking is counted in the agency's `arrest_transporting_officer_not_matched` annotation, with the message "The records for 3,093 of this agency's arrests name a transporting officer who is not matched to an officer on this agency's roster." when the count is 3,093

#### Scenario: Assisting officer with no TCOLE ID

- **WHEN** 1,186 bookings of an agency give an assisting officer who has no TCOLE ID
- **THEN** the agency has one `arrest_assisting_officer_not_matched` annotation with the message "The records for 1,186 of this agency's arrests name an assisting officer who is not matched to an officer on this agency's roster."

#### Scenario: Booking officer with no TCOLE ID

- **WHEN** 11,307 bookings of the agency give a booking officer who has no TCOLE ID
- **THEN** the agency has one `arrest_booking_officer_not_matched` annotation with the message "The records for 11,307 of this agency's arrests name a booking officer who is not matched to an officer on this agency's roster."

#### Scenario: No assisting officer

- **WHEN** a booking has no value in `assisting officers`
- **THEN** it is not counted in `arrest_assisting_officer_not_matched`

#### Scenario: Every officer has a TCOLE ID

- **WHEN** every officer of every role of an agency's arrests has a TCOLE ID
- **THEN** the agency has none of these annotations

### Requirement: The badge report

`data transform gov/irvingtx/arrests` SHALL write a report to the source's state folder with every badge, its names with their numbers of cells and periods, which names are holders, and whether it is a plain-case badge, and with every officer whose `badge_number` the run sets. The report SHALL name an officer only by the source's own ID.

#### Scenario: Badge that is not the plain case

- **WHEN** badge 1020 has the one name `STUMP,DAVID`, which is no officer's name
- **THEN** the report lists badge 1020 with the name `STUMP,DAVID`, its cells, and that it is not a plain-case badge

### Requirement: The badge report lists what needs the owner

The badge report SHALL list, for each role, the officers with no TCOLE ID by badge and name with the reason; every officer whose `badge_number` is another value than the officer's plain-case badge; every officer whose TCOLE ID from the placed file is another officer's than the saved match; and every saved name match of an earlier run whose officer is not the officer the run gives.

#### Scenario: Officer with no TCOLE ID

- **WHEN** `transporting officers` is `AGENT MILLER #X` on 2 bookings and the officer has no TCOLE ID
- **THEN** the report lists the badge `X` with `AGENT MILLER` under the role `transporting` with 2 bookings

#### Scenario: Saved name match that is not used

- **WHEN** an earlier run saved a name match of `ARTURO TORRES` to Arturo L Torres, and the run fills the arrests of badge 1257 and `TORRES,ARTURO` with Arturo Torres
- **THEN** the report lists that saved name match with both officers and 127 arrests

### Requirement: The badge report lists the cases that wait for Irving PD

On every run, the badge report SHALL hold a list of the cases that the file does not settle, each with its kind, its badge, its names, and their numbers of cells and periods. An officer that has a TCOLE ID from the placed file SHALL NOT be on the list.

#### Scenario: The list is made again

- **WHEN** `data transform gov/irvingtx/arrests` runs twice on the same acquired file and the same database
- **THEN** both runs write the same list

### Requirement: The kinds of badge cases on the list for Irving PD

The list SHALL have these kinds of cases about a badge: a badge with more than one holder; a badge whose one holder is no officer's name; an officer who is the one holder of more than one badge; a name on a badge inside another name's period; a badge value that starts with a letter; a badge value only in the `booking officer` column whose officers have no TCOLE ID.

#### Scenario: Badge with more than one holder

- **WHEN** badge 1249 has the holders `HOPSON,SABINE`, `BROWN,SABINE` and `FOUST,SABINE`
- **THEN** the list has badge 1249 as a badge with more than one holder, with the three names, their cells and their periods

#### Scenario: Officer with two badges

- **WHEN** one officer is the one holder of badge 470 from 2020-07-26 to 2023-02-15 and of badge R470 from 2021-12-02 to 2025-08-01
- **THEN** the list has that officer with both badges, and has R470 as a badge value that starts with a letter

### Requirement: The kinds of officer cases on the list for Irving PD

The list SHALL have these kinds of cases about an officer of a booking: an officer whose badge is one officer's and whose name is another's, who is filled with the named officer and still listed; an officer whose badge is a plain-case badge and whose name is no officer's; an officer filled by the name alone whose own plain-case badge is another badge.

#### Scenario: Badge of one officer, name of another

- **WHEN** an officer has the badge 1198, a plain-case badge of one officer, and the name `KENNEMUR,JERROD`, which names another officer
- **THEN** the list has that badge and name as an officer whose badge is one officer's and whose name is another's, with the officer of the badge and the officer of the name, and has it once

#### Scenario: Name alone, own badge is another

- **WHEN** an officer has the badge 1266 and the name `WAGNER,ANIBAL`, the TCOLE ID is filled by the name alone, and the plain-case badge of Anibal J Wagner is 1231
- **THEN** the list has that badge and name

### Requirement: Arrest counts for an officer count arresting links

The arrest views SHALL count, for an `agency_personnel` row, only the arrests linked to it with the role `arresting`.

#### Scenario: Transporting officer only

- **WHEN** an officer is linked to an arrest only with the role `transporting`
- **THEN** `site_arrest_coverage` does not count that arrest for the officer
