## ADDED Requirements

### Requirement: Each agency is searched back to its earliest active officer

The CourtListener acquire SHALL search each agency for dockets filed on or after the earliest start date of the agency's officers whose employment status is Current on the run date. An agency with no Current officer SHALL be searched for dockets filed on or after 2022-01-01.

#### Scenario: Long-serving officer

- **WHEN** an agency's Current officers started on 1988-11-21 and 2015-06-01
- **THEN** its searches ask for dockets filed on or after 1988-11-21

#### Scenario: Former officer started earlier

- **WHEN** an agency's earliest start date belongs to an officer who has left
- **THEN** that date is ignored and the earliest start date of its Current officers is used

#### Scenario: No active officer

- **WHEN** an agency is searched only because its officers left recently
- **THEN** its searches ask for dockets filed on or after 2022-01-01

### Requirement: A case is not linked to an officer who started later

The CourtListener transform SHALL NOT link a case to an officer whose job at the agency started after the case was filed.

#### Scenario: Job started after filing

- **WHEN** a case filed on 2021-05-06 names an officer whose job at the agency started on 2022-10-14
- **THEN** the case is not linked to that officer

#### Scenario: Two officers share the name

- **WHEN** a case filed on 2021-05-06 names two officers of one agency who share a name, and their jobs started on 2012-01-03 and 2022-10-14
- **THEN** the case is linked to the officer who started on 2012-01-03

#### Scenario: No start date

- **WHEN** the officer's job has no start date
- **THEN** the case can be linked to that officer
