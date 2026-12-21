# assignment-identities Specification

## Purpose

Define the identity of personnel assignments: POST assignments use their source-provided identity, TCOLE synthetic keys normalize whitespace, unchanged attribution identities are preserved, and structured text resolves whitespace one shared way.

## Requirements

### Requirement: POST assignments use their source-provided identity

MN POST SHALL emit one roster agency_personnel row (AgencyPersonnel) per agency and license held
by a roster contact, with source name `${agency.id}|${licenseId}`. A person holding
several licenses at one agency SHALL have one row per license; no roster row SHALL
overwrite another. History rows SHALL keep their keys. The existing role and date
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

### Requirement: POST roster rows report employment

Current roster rows SHALL set `reported_employment` `employed`; a license that leaves
the roster SHALL keep its row and its `reported_employment` `employed`.

#### Scenario: Current roster row

- **WHEN** a contact is on an agency's current roster
- **THEN** the row has no end date and `reported_employment` `employed`

### Requirement: TCOLE synthetic assignment keys normalize text whitespace

TCOLE SHALL trim APPOINTMENT and LICENSE when constructing assignment source
keys and replace runs of whitespace in these components with a single space.
Real source identifiers and raw acquired records SHALL NOT have their internal
whitespace rewritten. License-reference behavior SHALL remain unchanged.

#### Scenario: Repeated spaces reuse the original assignment mapping

- **WHEN** the source license text is `Telecommunications  Operator` and the
  durable ledger maps the corresponding single-space service tuple
- **THEN** the transform emits the single-space tuple
- **AND** ledger resolution returns the original canonical ID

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

### Requirement: Shared structured-text whitespace resolution

All sources SHALL use the same whitespace normalization for structured text
properties through the shared resolver registry: names and name parts, titles,
addresses and cities, display names, abbreviations, source names, phone numbers,
status labels, courts, and action labels. Normalize surrounding and repeated
whitespace while preserving casing unless the field already has a casing resolver.
Source-generated text
key components use the same pure function before identity lookup.

#### Scenario: The same field normalizes across sources

- **WHEN** MN POST or TCOLE emits an assignment title with surrounding or repeated spaces
- **THEN** the shared field resolver returns a trimmed single-space title
- **AND** the original source value remains inspectable

### Requirement: Whitespace resolution leaves other values alone

Absent values and explicit nulls SHALL remain distinct. Free-form narrative,
URLs, slugs, source identifiers, reference IDs, and JSON payloads SHALL NOT be
normalized by this resolver.
No cache policy marker or global invalidation is introduced.

#### Scenario: Narrative and identity values retain their meaning

- **WHEN** a case contains multiline narrative and a source-provided identity
- **THEN** those values retain their original whitespace
- **AND** only its configured structured text properties normalize

#### Scenario: A partial update does not clear omitted fields

- **WHEN** a configured text property is absent or explicitly null
- **THEN** resolution preserves undefined or null respectively
