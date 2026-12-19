## ADDED Requirements

### Requirement: Agencies have alternate names

Intake SHALL store any number of alternate names for an agency in `public.agency_alternate_name`, one row per agency and name, each with the source namespace and record that gave it in `data_source_values`. Intake MUST NOT change `agency.name` when it records an alternate name, and MUST NOT delete an alternate name.

#### Scenario: Two names from two sources

- **WHEN** one source names an agency "Hidalgo County CSCD" and a manual record adds "Hidalgo County Adult Probation"
- **THEN** the agency has two alternate name rows, each with its own source in `data_source_values`

#### Scenario: Source corrects its spelling

- **WHEN** a source that gave an alternate name later spells the agency differently
- **THEN** the earlier alternate name stays and the new spelling is added if it differs from the stored name

### Requirement: A source's own spelling is an alternate name

When intake imports an agency, it SHALL record the source's name, title-cased, as an alternate name if it differs from the stored name after lowercasing and replacing every run of characters other than letters and digits with one space.

#### Scenario: Abbreviated source name

- **WHEN** TCOLE names an agency "HARRIS CO. CONST. PCT. 4" and the stored name is "Harris County Constable Precinct 4"
- **THEN** the agency has the alternate name "Harris Co. Const. Pct. 4" from TCOLE

#### Scenario: Name differs only in case and spacing

- **WHEN** a source names an agency "BULVERDE POLICE DEPARTMENT" and the stored name is "Bulverde Police Department"
- **THEN** no alternate name is recorded

### Requirement: People can add alternate names

The `org/policeconduct/manual` source SHALL accept a record that adds an alternate name to an existing agency.

#### Scenario: Manual alternate name

- **WHEN** a manual record adds "Hidalgo County CSCD" to an agency
- **THEN** the agency has that alternate name with the manual record as its source

### Requirement: CourtListener searches alternate names

The CourtListener acquire SHALL search each of an agency's alternate names as a party name, in addition to its stored name and its county or "City of <place>", without searching the same name twice.

#### Scenario: Agency with an alternate name

- **WHEN** an agency named "Harris County Constable Precinct 4" in Spring has the alternate name "Harris Co. Const. Pct. 4"
- **THEN** the acquire searches "Harris County Constable Precinct 4", "Harris Co. Const. Pct. 4" and "Harris County"

### Requirement: Agency matching uses alternate names

Matching a source's agency name to a stored agency SHALL compare it with stored names and alternate names of agencies in the same state, and SHALL give no match when the name fits more than one agency.

#### Scenario: Match through an alternate name

- **WHEN** a source names "Hidalgo County CSCD" and one Texas agency has it as an alternate name
- **THEN** the source's name matches that agency

#### Scenario: Alternate name shared by two agencies

- **WHEN** a source's agency name fits the stored or alternate names of two agencies in the state
- **THEN** it matches neither
