## MODIFIED Requirements

### Requirement: POST assignments use their source-provided identity

MN POST SHALL emit one roster agency_personnel row (AgencyPersonnel) per agency and license held
by a roster contact, with source name `${agency.id}|${licenseId}`. A person holding
several licenses at one agency SHALL have one row per license; no roster row SHALL
overwrite another. Current roster rows SHALL set `reported_employment` `employed`;
a license that leaves the roster SHALL keep its row and its `reported_employment`
`employed`. History rows SHALL keep their keys. The existing role and date
interpretation SHALL remain.

#### Scenario: Existing POST assignment retains its canonical ID

- **WHEN** the durable ledger already maps a roster agency_personnel row's `${agency.id}|${licenseId}` key
- **THEN** the row resolves to that canonical ID
- **AND** discipline and coverage references target that key

#### Scenario: Two POST assignments at one agency

- **WHEN** a contact holds two licenses on one agency's roster
- **THEN** the transform emits two AgencyPersonnel rows, one keyed `${agency.id}|${licenseId}` for each license

#### Scenario: No source assignment identity is available

- **WHEN** a roster row has a blank `licenseId`
- **THEN** transform fails identifying the roster row
- **AND** no replacement key is invented

#### Scenario: Current roster row

- **WHEN** a contact is on an agency's current roster
- **THEN** the row has no end date and `reported_employment` `employed`

### Requirement: Preserve unchanged attribution identities

MN discipline and coverage source names SHALL retain their existing agency-based
keys. Every discipline and coverage record that points at an MN roster agency_personnel row
SHALL point at its `${agency.id}|${licenseId}` key.

#### Scenario: Assignment rekey does not rekey existing single-assignment links

- **WHEN** an existing attribution names a roster agency_personnel row by its `${agency.id}|${licenseId}` key
- **THEN** its source name remains unchanged and its assignment reference uses the `${agency.id}|${licenseId}` key

#### Scenario: Coverage link to an MN roster agency_personnel row

- **WHEN** an `org/psvproject/arrest-tracker` coverage link names an officer on an MN roster
- **THEN** its `coverage_link_agency_personnel` row references the roster agency_personnel row with the new key
