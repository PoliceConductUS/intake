## MODIFIED Requirements

### Requirement: Discipline identifies its person and issuing authority

Every MN POST disciplinary order MUST be a `LicenseAction` on each Minnesota license the person holds, keyed by the license and the action's `complaintId`. MN POST MUST use the action `contactId` to find the person's licenses. An order for a person with no Minnesota license, or with a missing or unknown person identity, MUST fail loudly. The order MUST NOT be linked to an assignment.

#### Scenario: Person with two licenses has one disciplinary action

- **WHEN** an order identifies a known contact with two Minnesota licenses
- **THEN** the transform emits one `LicenseAction` on each license, both labeled "Adverse Action"

#### Scenario: Existing action receives its subject and issuer

- **WHEN** migration `20261214000000_license_action_order_details.sql` runs
- **THEN** it drops `discipline` and `discipline_agency_personnel`, and the next Minnesota generate writes every order as a `LicenseAction` whose license names the person and issuer

#### Scenario: Person with no Minnesota license

- **WHEN** an order identifies a contact who holds no Minnesota license
- **THEN** the transform fails and names the case

#### Scenario: Duplicate source entries describe one existing case

- **WHEN** entries share contactId and complaintId and agree on substantive fields
- **THEN** one `LicenseAction` per license holds them and all raw entries and documents remain inspectable
- **AND** conflicting substantive fields or available document contents fail

### Requirement: Discipline carries what its order says

`license_action` MUST have nullable `case_number`, `document_url`, `end_date`, `allegation`, `violation`, `finding`, `chief_action` and `sanction` columns. The com/site/my/mnitservices/post-license-search transform MUST fill the five order fields on each order's `LicenseAction` from the document record whose URL matches the action's `documentURL`. When the order's document is not available, the five fields MUST be left out of the record so stored text stays. When the order lost its document to another order, the five fields MUST be null.

#### Scenario: an action with an analyzed document carries its fields

- **WHEN** the transform emits an order whose document record exists
- **THEN** the five order fields on the record equal the analysis

#### Scenario: an action with no document record carries nulls

- **WHEN** the transform emits an order with no document URL
- **THEN** the five order fields are null on the created row

#### Scenario: an action whose document is not available

- **WHEN** the transform emits an order whose document could not be downloaded
- **THEN** the five order fields are absent from the record

#### Scenario: an action linked to another order's document

- **WHEN** the state links an order to a document that prints another order's case number
- **THEN** the order's `document_url` and five order fields are null and it carries a `document-belongs-to-another-order` finding
