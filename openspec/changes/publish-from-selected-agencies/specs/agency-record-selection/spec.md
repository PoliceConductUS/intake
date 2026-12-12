## ADDED Requirements

### Requirement: Intake imports every valid record

Intake SHALL import every valid record: one that passes its source's malformed-record validation and is not in an `excluded.yaml`. No agency eligibility, root set or graph traversal SHALL decide what is imported. Which records are published is decided at each refresh (`publish-from-selected-agencies`).

#### Scenario: Agency with only ended assignments

- **WHEN** a valid agency's only assignments have end dates, and it has no linked case and no federal parent
- **THEN** the agency, its assignments, its personnel and their records are imported

#### Scenario: Reference data

- **WHEN** a licensing authority, location path or federal agency record is valid
- **THEN** it is imported, whatever agencies exist

## MODIFIED Requirements

### Requirement: Preserve evidence and identity

MN current roster assignments SHALL explicitly emit end_date null. Missing required data SHALL remain a visible validation error rather than being reported as successful import.

#### Scenario: MN current roster row

- **WHEN** MN POST emits a current roster assignment
- **THEN** its `end_date` is null

#### Scenario: TCOLE inactive status with an open assignment

- **WHEN** a department has STATUS INACTIVE but has a valid null-ended assignment
- **THEN** the source emits the candidates and intake imports them

### Requirement: Intake never deletes records

Intake SHALL NOT delete stored records.

#### Scenario: Last assignment ends

- **WHEN** the last open assignment of an agency receives an end date
- **THEN** intake records the end date and retains the agency, personnel, assignments, and stored history

#### Scenario: No qualifying assignment

- **WHEN** an agency has only ended assignments, no linked civil case, and no federal parent
- **THEN** intake imports its valid records and deletes none

### Requirement: Source adapters omit invalid records without weakening validation

The TCOLE source SHALL validate agency candidates against the canonical Agency spec and report and omit invalid records. city null SHALL remain invalid. Assignments and contacts referencing an omitted agency SHALL not be emitted. Raw source data SHALL remain intact. Omission SHALL NOT delete stored records.

#### Scenario: Department with invalid address data

- **WHEN** an agency candidate contains null city, address, or zip_code and fails the existing canonical spec
- **THEN** the source reports the agency source identity and invalid fields and omits the agency and its dependent assignments and contacts
- **AND** valid agency candidates are imported

## REMOVED Requirements

### Requirement: Include agency arrest aggregate descendants

**Reason**: Import no longer selects agencies or their descendants; an agency arrest profile is imported when valid and published when the walk reaches it.

**Migration**: Use "Intake imports every valid record" and `publish-from-selected-agencies`, "The walk records reached rows" (scenario "Arrest profile of a reached agency").

### Requirement: Open assignments and civil cases determine agency roots

**Reason**: Import no longer selects agencies; `selected_agency(as_of)` selects them at each refresh.

**Migration**: Use `publish-from-selected-agencies`, "One agency rule selects agencies".

### Requirement: Shared directed inclusion graph

**Reason**: Replaced by the approved foreign-key graph in `meta.approved_edge`, walked at refresh.

**Migration**: Use `publish-from-selected-agencies`, "The approved graph is stored in the database" and "The walk records reached rows".

### Requirement: Reference data remains independent

**Reason**: Every valid record is imported, so no kind needs to be an independent root.

**Migration**: Use "Intake imports every valid record".

### Requirement: Selection uses available case relationships

**Reason**: Import no longer selects; acquire searches `selected_agency` for the run's date.

**Migration**: Use `publish-from-selected-agencies`, "Acquire searches selected agencies".

### Requirement: Initial agency roots for an empty database

**Reason**: `InitialAgencyRoots` is deleted; every valid record is imported, and redirects come from the diff between builds.

**Migration**: None; delete `InitialAgencyRoots` envelopes, loaders, CLI options and tests.

### Requirement: Selected agencies include all their assignments

**Reason**: Split from "Open assignments and civil cases determine agency roots"; removed with it, for the same reason.

**Migration**: As for "Open assignments and civil cases determine agency roots".

### Requirement: Roots cover the graph before and after incoming records

**Reason**: Split from "Open assignments and civil cases determine agency roots"; removed with it, for the same reason.

**Migration**: As for "Open assignments and civil cases determine agency roots".

### Requirement: Traversal does not cross shared records

**Reason**: Split from "Shared directed inclusion graph"; removed with it, for the same reason.

**Migration**: As for "Shared directed inclusion graph".

### Requirement: Federal organizations include their offices

**Reason**: Split from "Reference data remains independent"; removed with it, for the same reason.

**Migration**: As for "Reference data remains independent".

### Requirement: Initial-root eligibility is decided once per run

**Reason**: Split from "Initial agency roots for an empty database"; removed with it, for the same reason.

**Migration**: As for "Initial agency roots for an empty database".

### Requirement: Initial roots reconcile production agency membership

**Reason**: Split from "Initial agency roots for an empty database"; removed with it, for the same reason.

**Migration**: As for "Initial agency roots for an empty database".

### Requirement: Production reconciliation does not filter or guess

**Reason**: Split from "Initial agency roots for an empty database"; removed with it, for the same reason.

**Migration**: As for "Initial agency roots for an empty database".

### Requirement: Initial roots use shared traversal and validation

**Reason**: Split from "Initial agency roots for an empty database"; removed with it, for the same reason.

**Migration**: As for "Initial agency roots for an empty database".

### Requirement: Selection preserves evidence and never deletes

**Reason**: Split from "Preserve evidence and identity". Import no longer selects, so this change drops its selection and exclusion sentences, and "Preserve evidence and identity" carries the one sentence it keeps.

**Migration**: Use "Preserve evidence and identity".
