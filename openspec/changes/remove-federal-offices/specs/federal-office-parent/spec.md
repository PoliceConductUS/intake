## ADDED Requirements

### Requirement: Agencies roll up to a federal agency through one parent

Agency SHALL have a nullable `parent_federal_agency_id` foreign key referencing FederalAgency. An agency with a federal parent SHALL be an ordinary agency written by the source that lists it. The federal agency page's branch data SHALL be the agencies whose parent identifies that federal agency; those agencies SHALL also remain under ordinary place URLs. The former FederalAgencyBranch table and envelope SHALL remain retired.

#### Scenario: A licensing agency belongs to a federal organization

- **WHEN** a TCOLE agency has a `parent_federal_agency_id` cache correction naming a federal organization's source name mapped in the TCOLE namespace
- **THEN** TCOLE emits the agency with that parent, resolved to the FederalAgency canonical ID through the source-name mapping before database writing
- **AND** the agency keeps its canonical Agency ID and slug and is written by TCOLE alone

#### Scenario: Agency has no federal parent

- **WHEN** an ordinary agency has no federal parent
- **THEN** its parent field is null and its existing behavior is unchanged

### Requirement: A source sets the federal parent by source name

A source SHALL set `parent_federal_agency_id` from its own data or through a `parent_federal_agency_id` cache correction. The value SHALL be the federal organization's source name, mapped in that source's namespace to the FederalAgency canonical ID and resolved by the standard reference chain.

#### Scenario: Parent from a cache correction

- **WHEN** a correction sets `parent_federal_agency_id` to `united-states-postal-inspection-service` on a TCOLE agency, and that name is mapped in the TCOLE namespace
- **THEN** the agency's parent resolves to that FederalAgency canonical ID

### Requirement: The federal source emits federal agencies only

The federal source SHALL emit only FederalAgency records, from `federal-agencies.yaml`, and SHALL NOT emit Agency records.

#### Scenario: Federal source output

- **WHEN** the federal source transforms its curated state
- **THEN** it returns only FederalAgency records
- **AND** it neither reads `offices.yaml` nor emits an Agency record

## REMOVED Requirements

### Requirement: Federal offices are ordinary agencies with one parent

**Reason**: Federal offices came from a hand-curated `offices.yaml` that no source lists. The federal source now emits federal agencies only.

**Migration**: Replaced by "Agencies roll up to a federal agency through one parent". Agencies get their federal parent from the source that lists them or a `parent_federal_agency_id` cache correction.
