## ADDED Requirements

### Requirement: The badge is the source's ID of the officer

In the namespace `gov/irvingtx/arrests`, the arresting officer's badge number, as the source wrote it, SHALL be a source ID of kind `AgencyPersonnel`. The source-name mapping of that namespace SHALL be the only record of which `agency_personnel` row a badge names. A mapped badge SHALL name the same row on every later run and after a reset.

#### Scenario: Mapped badge, changed roster

- **WHEN** badge 1257 is mapped to an officer, and a later run has another officer whose name fits the names on the badge better
- **THEN** the later run links the arrests of badge 1257 to the mapped officer and reads no name

#### Scenario: Mapped badge at another agency

- **WHEN** a badge is mapped to an `agency_personnel` row of an agency other than the arresting agency
- **THEN** the transform stops and names the badge

#### Scenario: Two badges of one officer

- **WHEN** badges 1209 and C2321 are both mapped to one `agency_personnel` row
- **THEN** the arrests of both badges are linked to that row

### Requirement: Acquire writes the badge list

`data acquire gov/irvingtx/arrests` SHALL write one entry for each distinct `Arr_Officer_Badge` of the `Arrest Data` sheet, with each `Arrest_Officer_Name` written beside it, as the source wrote it, and the number of rows for that name. It SHALL NOT read the assisting, transporting or booking officer columns for this list, and SHALL match nothing.

#### Scenario: Badge with two names

- **WHEN** badge 1266 is on 280 rows with the name `DERONCEY,MATHEW` and on 1 row with the name `WAGNER,ANIBAL`
- **THEN** the list has one entry for badge 1266 with those two names and the counts 280 and 1

#### Scenario: Badge only on an assisting officer

- **WHEN** a badge is written only in the `assisting officers` column
- **THEN** the list has no entry for it

### Requirement: A badge is matched to an officer once, by name

For a badge that is not mapped, the transform SHALL ask the data context for its officer, giving the arresting agency, the badge and the names with their row counts. The source SHALL have no matching rule of its own. The badge SHALL get an officer only when the names of one officer are on more than half of the badge's rows. A badge that gets an officer SHALL be mapped. A badge that gets no officer SHALL save nothing and SHALL be tried again on the next run.

#### Scenario: Stray row of another officer

- **WHEN** a badge has the name of officer A on 398 rows and the name of officer B on 1 row
- **THEN** the badge is mapped to officer A

#### Scenario: The only roster name is on one row

- **WHEN** badge 1266 has `DERONCEY,MATHEW` on 280 rows, which is no officer's name, and `WAGNER,ANIBAL` on 1 row, which is the name of one officer
- **THEN** badge 1266 gets no officer

#### Scenario: Officer added later

- **WHEN** a badge got no officer, and a later run has an officer whose name is on more than half of the badge's rows
- **THEN** the later run maps the badge to that officer

#### Scenario: Person with two rows at the agency

- **WHEN** the officer of a badge has two `agency_personnel` rows at the agency
- **THEN** the badge is mapped to the row that started last

### Requirement: A name on a badge is an officer's name only when first and last name are the same

In the first match of a badge, a name SHALL be the name of an officer only when its first name and last name are the same as the stored names of exactly one officer of that agency, with capitals, accents and punctuation ignored, and spaces and hyphens in a last name ignored. No short name, initial or other variant of a first or last name SHALL fit.

#### Scenario: Name that is a variant

- **WHEN** badge 1020 has only the name `STUMP,DAVID`, and the agency's only officer named Stump is Kenneth D Stump
- **THEN** badge 1020 gets no officer and nothing is saved

#### Scenario: Officer of another agency

- **WHEN** the only officer with the name on a badge is at another agency
- **THEN** the badge gets no officer

### Requirement: A middle name decides between officers with one first and last name

In the first match of a badge, when several officers of the agency have the first and last name of a source name, a middle initial in the source name SHALL fit the officer's middle name, and a source name with no middle name SHALL be the officer with no middle name when there is exactly one.

#### Scenario: One name, one officer

- **WHEN** badge 1257 has only the name `TORRES,ARTURO`, and the agency has Arturo Torres and Arturo L Torres
- **THEN** badge 1257 is mapped to Arturo Torres

#### Scenario: Middle initial

- **WHEN** badge 1268 has only the name `TORRES,ARTURO L`, and the agency has Arturo Torres and Arturo L Torres
- **THEN** badge 1268 is mapped to Arturo L Torres

### Requirement: An arrest is linked by its badge

For each booking whose badge has an officer, intake SHALL store one `arrest_agency_personnel` row with that officer's `agency_personnel` row and the source officer name as written. For a booking whose badge has no officer, intake SHALL store no `arrest_agency_personnel` row. The officer name SHALL NOT be used to link an arrest, and the source SHALL NOT call `resolvePersonnel`.

#### Scenario: Two names, two badges

- **WHEN** 127 bookings have badge 1257 and the name `TORRES,ARTURO`, 221 bookings have badge 1268 and the name `TORRES,ARTURO L`, and the badges are mapped to Arturo Torres and Arturo L Torres
- **THEN** Arturo Torres has 127 arrest links and Arturo L Torres has 221

#### Scenario: Badge with no officer and a roster name

- **WHEN** a booking's badge has no officer and its officer name is the name of one officer of the agency
- **THEN** the arrest is stored with its agency and no `arrest_agency_personnel` row

#### Scenario: Badge of one officer, name of another

- **WHEN** a booking has a badge mapped to officer A and the name of officer B
- **THEN** the arrest is linked to officer A

#### Scenario: Saved name match

- **WHEN** the call cache of `gov/irvingtx/arrests` holds a saved match of the text `ARTURO TORRES` to Arturo L Torres
- **THEN** the transform does not read it, and the saved match is unchanged

### Requirement: The owner adds a badge with a cache command

A cache command SHALL map a badge of `gov/irvingtx/arrests` to an `agency_personnel` row that is named by its source ID in the roster's namespace. It SHALL record the evidence text and the command, SHALL change no database row, and SHALL refuse a badge that is already mapped to another row.

#### Scenario: Badge added

- **WHEN** the owner runs `cache alias gov/irvingtx/arrests AgencyPersonnel 1020 '<TCOLE key of Kenneth D Stump's Irving row>' --existing-namespace gov/texas/tcole --evidence "..."`
- **THEN** badge 1020 is mapped to that row, and the next transform links the bookings with badge 1020 to it

#### Scenario: Badge already mapped

- **WHEN** badge 1257 is mapped to Arturo Torres and the owner runs the command for badge 1257 with Arturo L Torres's row
- **THEN** the command fails, names both rows' canonical IDs, and changes nothing

#### Scenario: Row not in the roster's namespace

- **WHEN** the source ID given is not mapped in the namespace given
- **THEN** the command fails and changes nothing

### Requirement: Badge findings are counted in annotations on the agency

An agency with bookings whose badge has no officer SHALL get one annotation with code `arrest_officer_not_matched` holding the number of those bookings. An agency with badge numbers that have no officer SHALL get one annotation with code `arrest_badge_without_officer` holding the number of those badge numbers. No arrest and no officer SHALL get an annotation with these codes. A count of zero SHALL give no annotation.

#### Scenario: Badges with no officer

- **WHEN** 139 badge numbers of an agency have no officer, on 7,000 bookings
- **THEN** the agency has one `arrest_badge_without_officer` annotation with the count 139 and the message "139 badge numbers in this agency's arrest records are not linked to an officer.", and one `arrest_officer_not_matched` annotation with the count 7,000

#### Scenario: Every badge has an officer

- **WHEN** every badge of an agency has an officer
- **THEN** the agency has no `arrest_badge_without_officer` annotation

### Requirement: A badge and a name of two officers are counted in an annotation on the agency

An agency with bookings whose badge has an officer and whose officer name is the name of another officer of the agency SHALL get one annotation with code `arrest_badge_and_name_differ` holding the number of those bookings. No arrest and no officer SHALL get an annotation with this code. A count of zero SHALL give no annotation.

#### Scenario: Badge and name differ

- **WHEN** 46 bookings have a badge mapped to one officer and the name of another officer
- **THEN** the agency has one `arrest_badge_and_name_differ` annotation with the count 46 and the message "In 46 of this agency's arrest records, the badge number and the officer's name point to two different officers. Each arrest is linked to the officer with that badge."

#### Scenario: No badge and name differ

- **WHEN** no booking of an agency has a badge mapped to one officer and the name of another officer
- **THEN** the agency has no `arrest_badge_and_name_differ` annotation

### Requirement: The badge report

`data transform gov/irvingtx/arrests` SHALL write a report to the source's state folder with every badge, its names and row counts, whether it has an officer and whether this run mapped it; for a badge with no officer, how many of its names are the name of one officer, of several, or of none; every officer who holds more than one badge; and every badge and name counted in `arrest_badge_and_name_differ`. The report SHALL name an officer only by the source's own ID.

#### Scenario: Two badges on one officer

- **WHEN** badges 1257 and 1268 are both mapped to one officer
- **THEN** the report lists that officer with both badges and the rows of each

#### Scenario: Badge to add

- **WHEN** badge 1020 has no officer and its one name is no officer's name
- **THEN** the report lists badge 1020 with the name `STUMP,DAVID`, its 33 rows, and one name that is no officer's
