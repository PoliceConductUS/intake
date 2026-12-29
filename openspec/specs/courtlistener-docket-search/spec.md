# courtlistener-docket-search Specification

## Purpose

Search CourtListener dockets for each agency back to the start date of its earliest active officer.

## Requirements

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
