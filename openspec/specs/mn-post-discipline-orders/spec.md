# mn-post-discipline-orders Specification

## Purpose

Define how intake imports MN POST discipline orders: discipline identifies its person and issuing authority, education completions and every license type attach to personnel, order documents are preserved and read, extracted text and analysis are cached by document hash, and discipline carries what its order says.

## Requirements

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

### Requirement: Education completions attach to personnel

PersonnelEducation MUST store id, personnel_id, name, completion_date, credits,
sponsor_name, and sponsor_instructor. ID MUST resolve through the source-name
ledger using courseId. Personnel MUST resolve from contactId. Missing identity
or conflicting duplicate source IDs MUST fail loudly. Nullable source values
remain null.

#### Scenario: Education survives repeat import

- **WHEN** the same completion is imported again
- **THEN** its canonical ID is unchanged and supplied fields are compared
- **AND** changed fields update through the normal mutation pipeline

#### Scenario: Completion belongs to an unknown person

- **WHEN** a completion contactId does not identify source personnel
- **THEN** transform fails naming the completion and missing person

### Requirement: Education completions follow included personnel and need a name

Education and discipline MUST be included when their personnel
is reached through an included agency, without pulling in another agency.
Course name MUST be nonblank. The source MUST omit unnamed completions and
report every omitted courseId and reason, preserving their raw source records.

#### Scenario: A completion has no course name

- **WHEN** a completion's course name is blank
- **THEN** the source omits it and reports its courseId and reason
- **AND** its raw source record is preserved

### Requirement: Import every MN POST license type for included personnel

MN POST transform MUST import every source license in each included person's
detail `licenses.POSTLicenseList`, including additional types and non-active
statuses. It MUST emit one AuthorityLicense per distinct normalized license
type and one License per person and authority-license type, preserving source
status and original issue date. It MUST NOT filter cancelled, expired, or other
non-active statuses.

#### Scenario: Additional license type attaches to an already licensed person

- **WHEN** a person's detail record includes Peace Officer and Part Time Peace
  Officer licenses
- **THEN** transform emits both AuthorityLicense types and both License
  holdings for that same Personnel
- **AND** it emits no extra Personnel or AgencyPersonnel for the second type

#### Scenario: Non-active license status is retained

- **WHEN** a detail license has Cancelled, Expired, or another non-active status
- **THEN** the License record retains the source status and original issue date

### Requirement: MN POST license records stay consistent and within the agency graph

Repeated person/type entries with matching fields MUST
coalesce; conflicting fields MUST fail loudly. License identity MUST remain
stable through the existing source-name mapping. These records MUST NOT add an
agency or assignment beyond the included agency graph.

#### Scenario: Duplicate license source rows agree

- **WHEN** the same person and normalized license type appears repeatedly with
  identical status and issue date
- **THEN** transform emits one stable License record
- **AND** conflicting values fail with the person and license type identified

#### Scenario: License references unknown personnel

- **WHEN** a license contactId is absent from the included Personnel records
- **THEN** transform fails naming the source license and missing contactId

### Requirement: Acquire preserves and reads every disciplinary order document

The `sources/com/site/my/mnitservices/post-license-search/acquire.ts` phase MUST download the document behind every
disciplinary action's `documentURL`, preserve it unchanged as
`documents/<stem>.pdf`, extract its text page by page (the embedded text
layer, or OCR of a page without one), and have the text analyzed for what the
order says. A document the site no longer serves MUST be reported in the skip
report and MUST NOT produce a document record.

#### Scenario: an unavailable order is reported, not fabricated

- **WHEN** the site returns 404, or a content-delivery page that serves no
  file, for an action's document URL
- **THEN** no PDF or document record is written and the skip report lists the
  URL, its citing actions, and the reason

#### Scenario: a resumed acquire re-does nothing already on disk

- **WHEN** acquire runs again with a document's PDF and record already present
- **THEN** it fetches, extracts, and analyzes nothing for that document

### Requirement: Each disciplinary order has one document record

Acquire MUST write one `documents/<stem>.document.json` per distinct
document URL carrying the URL, the citing actions, the PDF's sha256 and size,
the per-page text with its extraction method, the joined text, and the
analysis.

#### Scenario: an available order becomes a preserved PDF and a document record

- **WHEN** acquire fetches an action's document URL and receives a PDF
- **THEN** the PDF is written unchanged, its text extracted, its analysis
  produced, and a document record written keyed by the URL

### Requirement: Extracted text and analysis are cached by document hash

Acquire MUST cache a document's extracted text and analysis in source state
keyed by the PDF's sha256, stamped with the analysis model and prompt version.
An unchanged document MUST NOT be re-extracted; it MUST be re-analyzed only
when the model or prompt version differs from the cached one.

#### Scenario: a fresh acquire reuses the cache for an unchanged document

- **WHEN** a fresh acquire downloads a document whose sha256 is cached
- **THEN** its document record is written from the cache without extracting or
  analyzing again

#### Scenario: a prompt-version change re-analyzes cached documents

- **WHEN** the analyzer's prompt version differs from the cached one
- **THEN** the cached text is reused and the document is analyzed again

### Requirement: Analysis reports the order in its own words

The analysis MUST return `allegation`, `violation`, `finding`, `chief_action`,
and `sanction`, each a string in the document's own words or null when the
document does not state it. New automated analysis MUST fail loud on a refused
or unparsable response, and MUST require `ANTHROPIC_API_KEY` only when a
document needs analyzing.

#### Scenario: a cached-only run needs no API key

- **WHEN** every document's analysis is already cached
- **THEN** acquire completes without `ANTHROPIC_API_KEY`

#### Scenario: a new document without an API key fails loud

- **WHEN** a document needs analyzing and `ANTHROPIC_API_KEY` is unset
- **THEN** acquire fails naming the missing key

### Requirement: A reviewed Codex result can satisfy the analysis cache

A manually reviewed Codex result MAY satisfy the
cache only when it carries the `codex-document-review` method, the current
prompt version, and page-specific supporting passages for each field; its
document record MUST preserve that receipt and MUST NOT claim Claude produced
it.

#### Scenario: a page-cited Codex review resumes without an Anthropic key

- **WHEN** an unchanged document has a `codex-document-review` cache entry
  with the current prompt version and page-specific field evidence
- **THEN** acquire writes its analysis and review receipt without invoking the
  automated analyzer
- **AND** the document record identifies `codex-document-review` as its
  analysis method

### Requirement: A license action carries what its document says

`license_action` MUST have nullable `case_number`, `document_url` and `end_date` columns and five nullable decision fields: `allegation`, `violation`, `finding`, `chief_action` and `sanction`. The com/site/my/mnitservices/post-license-search transform MUST fill the decision fields on each POST disciplinary action's `LicenseAction` from the document record whose URL matches the action's `documentURL`.

#### Scenario: an action with an analyzed document carries its fields

- **WHEN** the transform emits a license action whose document record exists
- **THEN** the five decision fields on the record equal the analysis

#### Scenario: an action with no document record carries nulls

- **WHEN** the transform emits a license action with no document URL
- **THEN** the five decision fields are null on the created row

### Requirement: A license action takes no fields from another action's document

When the document prints another license action's case number, the decision fields MUST be null. A case number matches only as a whole token, not as the start of a longer number.

#### Scenario: an action linked to another license action's document

- **WHEN** the state links a license action to a document that prints another license action's case number
- **THEN** the license action's `document_url` and five decision fields are null and it carries a `document-belongs-to-another-license-action` finding

### Requirement: A license action with an unavailable document is reported

When a license action's document is not available, the five decision fields MUST be left out of the record so stored text stays, the record MUST have no `document_url`, and the license action MUST carry a `license-action-document-unavailable` finding whose message gives the download failure reason. This holds also when license actions with different case numbers cite the one document; the transform MUST NOT fail on it.

#### Scenario: an action whose document is not available

- **WHEN** the transform emits a license action in case PB20-1-09 whose document the state's site answered with 404
- **THEN** the five decision fields and `document_url` are absent from the record
- **AND** it carries a `license-action-document-unavailable` finding reading "The document for the license action in case PB20-1-09 could not be downloaded from the state's site (the site returned 404), so its details are not shown."

#### Scenario: an unavailable document cited by license actions with different case numbers

- **WHEN** license actions in two different cases cite one document that could not be downloaded
- **THEN** the transform does not fail, and each license action has no `document_url` and carries its own `license-action-document-unavailable` finding

### Requirement: Chain bounded batches of record resolution

Shared graph selection and mutation generation MUST start record resolution in ordered batches, chaining each batch after the previous batch completes. Resolution within a batch MUST remain concurrent and use the existing lazy memoization and same-tick BatchLoader coalescing. A failed batch MUST reject the operation without starting subsequent batches. Record ordering, recurring-identity convergence, canonical IDs, field comparisons, and emitted mutation semantics MUST remain unchanged.

#### Scenario: A large kind resolves through chained batches

- **WHEN** one kind contains more records than one resolution batch
- **THEN** the next batch starts only after the preceding batch completes
- **AND** concurrent requests within each batch use the existing coalescer
- **AND** results retain source registration order regardless of completion order

#### Scenario: A failed batch stops admission

- **WHEN** a record resolution rejects
- **THEN** the operation rejects with that failure
- **AND** no subsequent batch starts
- **AND** no partial mutation envelope is reported as successful

### Requirement: A null MN POST field holds no data

The MN POST transform SHALL read a field that is null as a field that holds no data, the same as a missing field; a field of another type SHALL be a changed shape that stops the transform, naming the file (owner, 2026-12-22). A required field that is null SHALL stop the transform as a missing one does.

#### Scenario: Null list

- **WHEN** an officer detail file has `education`, `activeEmployment` or `disciplinaryActions` null
- **THEN** the transform reads it as a missing list

#### Scenario: Null optional field

- **WHEN** a roster row, a detail license, or an officer in `discipline-personnel.json` has `licenseType`, `status` or `originalLicenseIssueDate` null
- **THEN** the transform reads it as no data, as when the field is missing

#### Scenario: Null required field

- **WHEN** an `activeEmployment` row has `agencyName` null
- **THEN** the transform throws the same error as for a blank `agencyName`

#### Scenario: Field of another type

- **WHEN** one of those fields is a number
- **THEN** the transform stops as for a changed shape, naming the file
