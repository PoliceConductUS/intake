# agency-record-selection Specification

## Purpose

Select new records through qualifying agency roots across sources while preserving stored records, factual updates, canonical identities, and source evidence.

## Requirements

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

### Requirement: Shared agency address validation rejects approved placeholders

Shared Agency field validation SHALL reject city and address values NULL, 0, x, xx, -----, N/A, and test after trimming and case-folding. These rules SHALL apply to canonical agency artifacts and create/update validation for every source. Ambiguous short addresses such as 341, rere, and 12t SHALL NOT be banned by this change. No global string validator SHALL be tightened for unrelated fields.

#### Scenario: Invalid placeholder address from any source

- **WHEN** an Agency contains one of the approved address or city placeholders, including mixed case or surrounding whitespace
- **THEN** the canonical field validation rejects it

### Requirement: Shared agency ZIP validation

ZIP values SHALL match five digits or ZIP+4 and SHALL NOT start with an all-zero five-digit ZIP. Existing optional artifact fields SHALL remain optional; required create fields SHALL remain required.

#### Scenario: Postal format

- **WHEN** an agency ZIP is 0, 00000, 00000-0000, or a malformed ZIP
- **THEN** it is rejected
- **AND** valid ZIPs with leading zeros and valid ZIP+4 values remain accepted

### Requirement: Retired duplicate Texas agency pages

The duplicate agency identities `azc6n47oplmlxa1cu0izal7wwoyv` / `dallas-police-department-tx-woyv`, `vt2zc6c6hi4k2665vm30h4ltpy90` / `fort-worth-police-department-tx-py90`, and `vxvk51wclfh4urgbdwxt46bf28dj` / `texas-department-of-public-safety-tx-28dj` SHALL NOT be restored as agencies by manual intake or included in local agency build inputs. Their presence in the production sitemap SHALL NOT cause bootstrap restoration.

#### Scenario: Manual restoration attempts to recreate a rejected duplicate

- **WHEN** manual intake emits any of the three retired Agency source keys
- **THEN** the existing explicit-exclusion stage removes that agency before writing import artifacts
- **AND** the corresponding selected survivor is not excluded

### Requirement: Surviving Texas agency identities keep their relationships

The selected existing identities SHALL remain `cm76wpxb701ggvrvgmu50aa9n` / `dallas-police-department-d32dea`, `cm7a0bgon037gewvgoqo5jqsu` / `fort-worth-police-department-a80e5e`, and `cm7a0bgoo03ekewvgxw2elv24` / `texas-department-of-public-safety-7f40bb`. Existing relationships SHALL remain attached to surviving records; this retirement does not authorize fabricating missing historical relationships or deleting personnel or cases.

#### Scenario: Agency pages generated from the rebuilt database

- **WHEN** agency build inputs are read from the rebuilt local database
- **THEN** none of the three rejected IDs or slugs is present
- **AND** all three selected survivor IDs and slugs remain unchanged

### Requirement: Retired duplicates are recorded, not deleted

Explicit manual-source exclusions SHALL record the retired identities and the selected survivors. Historical raw inputs SHALL remain preserved as evidence and SHALL NOT be treated as active seed inputs. Ordinary intake SHALL remain non-deleting.

#### Scenario: Raw inputs for a retired duplicate

- **WHEN** historical raw inputs describe a retired duplicate agency
- **THEN** the manual-source exclusions record that retired identity and its selected survivor
- **AND** the raw inputs remain preserved as evidence, are not used as active seed inputs, and ordinary intake deletes nothing

### Requirement: Deferred Minnesota identity reconciliation

This reconciliation SHALL leave the existing local canonical IDs, slugs and source mappings of Brooklyn Center Police Department, Minneapolis Police Department, Minnesota State Patrol and St. Anthony Police Department unchanged. Their production/local identity differences SHALL be reported as explicitly deferred, not silently merged or declared resolved.

#### Scenario: Skipped Minnesota identity difference

- **WHEN** the rebuilt local database contains one of the four deferred Minnesota agencies under a slug different from the production page
- **THEN** this correction preserves its existing local ID/slug and source mapping
- **AND** the audit reports the production difference as deferred by user direction

### Requirement: Federal identity corrections stay narrow

Forward and reverse mappings SHALL agree, and replaced mapping evidence SHALL remain inspectable. These corrections SHALL NOT broaden agency selection or merge distinct agencies or district offices.

#### Scenario: Mappings after a federal identity correction

- **WHEN** a confirmed federal office mapping is in place
- **THEN** its forward and reverse mappings agree and the replaced mapping evidence remains inspectable
- **AND** no other agency or district office is selected or merged because of it

### Requirement: Intake imports every valid record

Intake SHALL import every valid record: one that passes its source's malformed-record validation and is not in an `excluded.yaml`. No agency eligibility, root set or graph traversal SHALL decide what is imported. Which records are published is decided at each refresh (`publish-from-selected-agencies`).

#### Scenario: Agency with only ended assignments

- **WHEN** a valid agency's only assignments have end dates, and it has no linked case and no federal parent
- **THEN** the agency, its assignments, its personnel and their records are imported

#### Scenario: Reference data

- **WHEN** a licensing authority, location path or federal agency record is valid
- **THEN** it is imported, whatever agencies exist
