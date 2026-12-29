## ADDED Requirements

### Requirement: Agency names spell out abbreviations

Intake SHALL store each agency name with every abbreviation in the `expand-agency-abbreviations` word table spelled out, with "Comm." and "Tech." spelled out where a context rule settles them, and with the acronym "CSCD" spelled out as "Community Supervision and Corrections Department". Intake MUST NOT change "St.", "No.", "Inc.", any other acronym, or any other text of the name.

#### Scenario: Constable office name

- **WHEN** a source publishes the agency name "Harris Co. Const. PCT. 4"
- **THEN** intake stores "Harris County Constable Precinct 4"

#### Scenario: Attorney's office name

- **WHEN** a source publishes "Cameron Co. Dist. Atty.'s Office"
- **THEN** intake stores "Cameron County District Attorney's Office"

#### Scenario: Abbreviation settled by context

- **WHEN** a source publishes "Mclennan Comm. College Police Department" or "Southwest Reg. Comm. Center"
- **THEN** intake stores "Mclennan Community College Police Department" and "Southwest Regional Communications Center"

#### Scenario: Community supervision department

- **WHEN** a source publishes "154TH JUDICIAL DISTRICT CSCD"
- **THEN** intake stores "154th Judicial District Community Supervision and Corrections Department"

#### Scenario: Saint and number stay

- **WHEN** a source publishes "St. Edwards Univ. Police Department" or "Lubbock Co. Water Dist. No. 1"
- **THEN** intake stores "St. Edwards University Police Department" and "Lubbock County Water District No. 1"

### Requirement: Agency matching uses the expanded name

When intake matches an agency name a source gives to a stored agency, it SHALL expand both names with the same rule before comparing them.

#### Scenario: Source uses the abbreviated name

- **WHEN** a source names "Harris Co. Const. PCT. 4" and the stored agency is "Harris County Constable Precinct 4"
- **THEN** the source's name matches that agency
