## RENAMED Requirements

- FROM: `### Requirement: Discipline identifies its person and issuing authority`
- TO: `### Requirement: A POST disciplinary action identifies its person and issuing authority`
- FROM: `### Requirement: Discipline carries what its order says`
- TO: `### Requirement: A license action carries what its document says`

## MODIFIED Requirements

### Requirement: A POST disciplinary action identifies its person and issuing authority

Every MN POST disciplinary action (source field `disciplinaryActions`) MUST be a `LicenseAction` on each Minnesota license the person holds, keyed by the license and the action's `complaintId`. MN POST MUST use the action `contactId` to find the person's licenses. A POST disciplinary action for a person with no Minnesota license, or with a missing or unknown person identity, MUST fail loudly. The license action MUST NOT be linked to an assignment.

#### Scenario: Person with two licenses has one disciplinary action

- **WHEN** a POST disciplinary action identifies a known contact with two Minnesota licenses
- **THEN** the transform emits one `LicenseAction` on each license, both labeled "Adverse Action"

#### Scenario: Existing action receives its subject and issuer

- **WHEN** migration `20261214000000_license_action_details.sql` runs
- **THEN** it drops `discipline` and `discipline_agency_personnel`, and the next Minnesota generate writes every POST disciplinary action as a `LicenseAction` whose license names the person and issuer

#### Scenario: Person with no Minnesota license

- **WHEN** a POST disciplinary action identifies a contact who holds no Minnesota license
- **THEN** the transform fails and names the case

#### Scenario: Duplicate source entries describe one existing case

- **WHEN** entries share contactId and complaintId and agree on substantive fields
- **THEN** one `LicenseAction` per license holds them and all raw entries and documents remain inspectable
- **AND** conflicting substantive fields or available document contents fail

### Requirement: A license action carries what its document says

`license_action` MUST have nullable `case_number`, `document_url`, `end_date`, `allegation`, `violation`, `finding`, `chief_action` and `sanction` columns. The com/site/my/mnitservices/post-license-search transform MUST fill the five decision fields (`allegation`, `violation`, `finding`, `chief_action`, `sanction`) on each POST disciplinary action's `LicenseAction` from the document record whose URL matches the action's `documentURL`. When the document is not available, the five fields MUST be left out of the record so stored text stays, the record MUST have no `document_url`, and the license action MUST carry a `license-action-document-unavailable` finding whose message gives the download failure reason. This holds also when license actions with different case numbers cite the one document; the transform MUST NOT fail on it. When the document prints another license action's case number, the five fields MUST be null. A case number matches the document text only as a whole token, not as the start of a longer number.

#### Scenario: an action with an analyzed document carries its fields

- **WHEN** the transform emits a license action whose document record exists
- **THEN** the five decision fields on the record equal the analysis

#### Scenario: an action with no document record carries nulls

- **WHEN** the transform emits a license action with no document URL
- **THEN** the five decision fields are null on the created row

#### Scenario: an action whose document is not available

- **WHEN** the transform emits a license action in case PB20-1-09 whose document the state's site answered with 404
- **THEN** the five decision fields and `document_url` are absent from the record
- **AND** it carries a `license-action-document-unavailable` finding reading "The document for the license action in case PB20-1-09 could not be downloaded from the state's site (the site returned 404), so its details are not shown."

#### Scenario: an unavailable document cited by license actions with different case numbers

- **WHEN** license actions in two different cases cite one document that could not be downloaded
- **THEN** the transform does not fail, and each license action has no `document_url` and carries its own `license-action-document-unavailable` finding

#### Scenario: an action linked to another license action's document

- **WHEN** the state links a license action to a document that prints another license action's case number
- **THEN** the license action's `document_url` and five decision fields are null and it carries a `document-belongs-to-another-license-action` finding
