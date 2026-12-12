## MODIFIED Requirements

### Requirement: Open assignments and civil cases determine agency roots

Shared intake SHALL select the unique UNION of agency IDs referenced by assignments whose effective end_date is exactly null and agency IDs linked to a civil case. The current schema represents case-agency connections through CivilCasePersonnel -> AgencyPersonnel -> Agency; selection SHALL use that relationship without introducing a CaseAgency table. Agency STATUS SHALL NOT determine selection. All current and past assignments at a selected agency SHALL be included, along with their personnel. For each import, assignment/case root agencies SHALL be the union of agencies qualifying before and after incoming records are overlaid on the stored canonical graph. Traversal SHALL follow the effective incoming graph. This retains the agency as a root for the dataset that closes its last open assignment. Later sources can attach data to previously imported assignments. Missing end_date in a new candidate SHALL NOT independently establish a qualifying assignment.

#### Scenario: Past employment at a qualifying agency

- **WHEN** A has one null-ended assignment and one ended assignment
- **THEN** A, both assignments, and both personnel are selected

#### Scenario: Shared personnel do not qualify another agency

- **WHEN** a selected person has a historical assignment at B and B has no null-ended assignments, or linked civil case
- **THEN** B and that assignment are not selected

#### Scenario: Incoming end date supersedes stored null

- **WHEN** an incoming assignment closes the only stored open assignment at an agency with no linked civil case
- **THEN** the agency remains a root for this import because it qualified before the update
- **AND** its new end date is stored; that ended assignment does not qualify the agency for subsequent imports

#### Scenario: Agency with a federal parent and no open assignment

- **WHEN** an agency has `parent_federal_agency_id` set, only ended assignments and no linked civil case
- **THEN** it is not a root, the same as an agency without a federal parent

### Requirement: Shared directed inclusion graph

Intake SHALL declare the inclusion edges as shared metadata and traverse them only in their declared direction. Agency descendants include assignments, personnel, licenses, license actions, agency contacts, assignment-linked cases, reviews, disciplines, coverage, arrest profiles, and their evidence links. Traversal SHALL NOT expand through shared cases or personnel into other assignments or through reference data into unrelated records. A federal organization SHALL NOT be a traversal bridge to the agencies that reference it. Explicitly excluded records SHALL remain excluded. Selected records SHALL NOT retain a required reference to a deliberately unselected candidate.

#### Scenario: Case references two agencies

- **WHEN** a civil case links assignments at two agencies, including an agency with only historical assignments
- **THEN** both agency IDs enter the root union and both case links are selected
- **AND** all assignments at both agencies and their directed descendants are selected

#### Scenario: Case root alone

- **WHEN** an agency has no null-ended assignments but a civil case references one of its historical assignments
- **THEN** it is selected as a case root

#### Scenario: Overlapping root sets

- **WHEN** an agency has both a null-ended assignment and a linked civil case
- **THEN** the agency and each reachable record are selected once

#### Scenario: Later source adds a report

- **WHEN** a report source references an existing assignment at a qualifying agency
- **THEN** the report, assignment link, and report evidence links are selected without requiring the source to re-emit the agency

### Requirement: Reference data remains independent

State/location records, licensing authorities, authority license types, and federal organization reference records SHALL remain independently importable. Intake SHALL derive independent root kinds from the shared inclusion graph as kinds without an incoming inclusion edge, without a per-kind allowlist. An agency's `parent_federal_agency_id` SHALL be a reference to its federal organization, not an inclusion edge: the agency is selected by its own assignments and linked civil cases, and its federal organization is retained as reference data. A license SHALL retain its reference to its state's authority without making that authority a traversal bridge to unrelated licenses or personnel.

#### Scenario: Shared licensing authority

- **WHEN** selected and unselected personnel have licenses from the same authority
- **THEN** the reference authority is retained and only licenses reached from selected personnel or assignments are selected

#### Scenario: Federal offices without personnel or cases

- **WHEN** an Agency candidate references a federal organization through `parent_federal_agency_id` and has no open assignment and no linked civil case
- **THEN** the agency is not selected, and the federal organization is retained as reference data
- **AND** agencies that reference the same federal organization are selected only by their own assignments and linked civil cases

### Requirement: Intake never deletes records

Intake SHALL NOT delete stored records. Inclusion eligibility SHALL govern new records; incoming updates to an existing canonical record SHALL remain eligible even when its agency no longer qualifies. Retaining an existing record SHALL NOT itself qualify the agency or select new descendants.

#### Scenario: Last assignment ends

- **WHEN** the last open assignment receives an end date and its agency has no linked case
- **THEN** intake records the end date and retains the agency, personnel, assignments, and stored history
- **AND** new descendants are selected in that import because the agency qualified before the update; subsequent imports use the updated graph

#### Scenario: No qualifying assignment

- **WHEN** an agency has only ended assignments, and no linked civil case
- **THEN** its unimported candidates remain inspectable but produce no create mutations; updates to stored records remain eligible

## REMOVED Requirements

### Requirement: Confirmed cross-source federal agency identities

**Reason**: The federal source no longer emits agencies, so the federal source names `fbi-headquarters`, `dea-headquarters`, `atf-headquarters` and `usss-headquarters` are no longer resolved. Pointing them at TCOLE agencies made two sources write the same fields of four agency rows.

**Migration**: TCOLE agencies 509500, 509501, 509503 and 509504 keep their canonical IDs and slugs and are written by TCOLE alone. Their federal organization is set through `parent_federal_agency_id` cache corrections. The four federal ledger mappings stay in the workspace unread.
