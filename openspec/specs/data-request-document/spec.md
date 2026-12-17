# data-request-document Specification

## Purpose

Define the public-records data request document the Institute sends to agencies: what it requests, how it differs from import contracts, its standard disclosures, the optional simplified format, and its terms for release, redaction, cost and updates.

## Requirements

### Requirement: Request raw records and histories

The generated document SHALL omit the derived ArrestProfile record type and include a linked raw source-data model covering CAD calls, units and employees, incidents, stops, searches, citations, arrests, jail admissions and custody episodes, housing, holds, bond, transfers, release, grievances, services, in-custody deaths, use of force, charges, prosecution, court cases, and dated status/outcome history.

#### Scenario: Regenerate the provider document

- **WHEN** the generator runs against a schema containing arrest_profile
- **THEN** the output omits ArrestProfile, retains supported provider record definitions, and includes the raw request model with row meanings, field types, source identifiers, link tables, history dates, and delivery conventions

### Requirement: Request personnel, organization, and system records

The generated document SHALL include event demographics and employee badge, title, salary, complaint, commendation, discipline, education, field-training, supervisor, and organization history, beats and historical boundaries, shifts, timesheets, and overtime authorization and earnings, historical GIS shapes, task forces and membership, funding/grants/budgets, expenses/contracts/payments, assets, and a complete maintained-system/table/field catalog.

#### Scenario: Accept a native system export

- **WHEN** a source provides a native LERMS, CAD, JMS, court, or HR export
- **THEN** the document requests its product/profile/version, dictionary, identifiers, and crosswalks and treats the model as a coverage and mapping target rather than requiring a custom internal-schema export

### Requirement: Distinguish requests from import contracts

The document SHALL distinguish source-data requests from currently supported database-derived import records, state likely custodians and evidence-based availability, and preserve source meanings and one-to-many relationships. Raw request-model revisions SHALL be identified separately from database migration versions.

#### Scenario: Request data beyond current import support

- **WHEN** a provider reads a raw activity or personnel-history model
- **THEN** the document identifies it as requested source data, permits documented native exports with file-level provenance and field/type mappings instead of custom reshaping, and does not claim automatic canonical import support or universal department availability

### Requirement: Standard request and redaction disclosure

The generated document SHALL provide reusable request text for the maintained data model/catalog and publicly releasable source records covering the preceding five years for the initial request and any records added or changed since the last request for subsequent requests, including changes to older records.

#### Scenario: A later request follows an earlier one

- **WHEN** an agency receives a subsequent request
- **THEN** the reusable request text asks for records added or changed since the last request, including changes to older records

### Requirement: Redaction convention

The generated document SHALL describe a response-scoped `<redacted:reason-id>` convention, unpadded generated reason IDs such as R1 and R2, a separate reason dictionary preserving custodian explanations and cited authority, and a log for native-format, partial, record, file, attachment, or geometry withholding. The convention SHALL distinguish withholding from unknown or unavailable values without claiming any particular exemption is valid.

#### Scenario: A custodian withholds a field or file

- **WHEN** a response contains inline redaction tokens or omitted records/files
- **THEN** the request describes how to identify the omission and reference its reason separately, preserve native data types via a companion log, and retain missing reasons as visible gaps rather than inventing explanations

### Requirement: IACP checklist and tailored request option

The introduction and reusable request SHALL use native electronic exports as the default and explicitly accept NIBRS and N-DEx-compatible exports. They SHALL invite the agency to respond with its full data model when a tailored specification would make production easier or less expensive and state that we will submit a new request following the native format as closely as possible.

#### Scenario: Agency prefers a tailored request

- **WHEN** an agency chooses to supply its complete model first
- **THEN** the document describes the tables, fields, definitions, relationships, and export-format information needed to prepare the new request

### Requirement: IACP data-category checklist

An IACP/IJIS Version IV data-category checklist with chapter references SHALL appear near the top before technical formatting instructions; supplemental requested categories SHALL remain distinguishable from the IACP checklist. IACP SHALL NOT be described as a universal export schema.

#### Scenario: Reading the checklist

- **WHEN** the document is generated
- **THEN** the IACP/IJIS Version IV checklist with chapter references appears before the technical formatting instructions
- **AND** supplemental categories are distinguishable from it and IACP is not described as a universal export schema

### Requirement: Quarterly updates and publication partnership

The introduction and reusable request SHALL ask for quarterly exports of records added or changed since the date of the last request and ask the agency to recommend a process, including new requests, recurring requests, or scheduled exports. They SHALL state that data is requested for analysis and publication on PoliceConduct.org and invite useful partnerships, including periodic publication enabling agencies to direct requesters to published records for free.

#### Scenario: Agency considers an ongoing data partnership

- **WHEN** the agency reads the request
- **THEN** it can identify the intended use, requested update cadence and incremental scope, and the invitation to recommend a process and partnership arrangement

### Requirement: Optional simplified format and explicit availability

The document SHALL be titled Public Data Request, begin with the Standard public-data request immediately after the document title, followed by the IACP checklist and coverage guidance before technical format examples, and place the schema-derived Simplified Export Format at the end as an optional appendix for agencies without another export format.

#### Scenario: Document order

- **WHEN** the document is generated
- **THEN** it is titled Public Data Request and opens with the Standard public-data request, then the IACP checklist and coverage guidance
- **AND** the Simplified Export Format is the last section, as an optional appendix

### Requirement: Explicit dataset and field availability

The document SHALL request explicit dataset and field availability, distinguish no matching records or data not maintained from withholding, and permit header-only CSVs with an availability entry or an explicit entry without a file when columns are unknown. Missing files and blank cells SHALL NOT establish absence or redaction.

#### Scenario: Agency does not hold a requested dataset

- **WHEN** an agency lacks requested data
- **THEN** it can supply a header-only CSV and availability status or an explicit availability entry rather than silently omitting the dataset, without using a redaction marker

### Requirement: Lawful release and prompt redacted production

The opening request SHALL seek only information lawfully releasable to the public under applicable law. It SHALL state a preference for a prompt redacted export and a separate later request for any omitted material the requester decides it needs.

#### Scenario: The opening request

- **WHEN** the document is generated
- **THEN** the opening request seeks only information lawfully releasable to the public
- **AND** it prefers a prompt redacted export, with any omitted material left to a separate later request

### Requirement: Redaction instead of a legal ruling

The opening request SHALL expressly authorize documented redaction or omission of protected portions and portions for which the agency would otherwise seek an Attorney General decision or other legal ruling, excluding those portions from the current request so the remaining data can be produced promptly without a ruling where permitted by law.

#### Scenario: Some data would require a legal ruling

- **WHEN** the agency identifies portions it would otherwise submit for a ruling
- **THEN** the request authorizes omitting those portions from the current export, documenting them under the redaction specification, and promptly producing the remaining lawfully releasable data, with any later request for the omitted material handled separately

### Requirement: No-cost response and documented cost omissions

The request SHALL seek a response at no cost and authorize no charges. It SHALL permit redaction or omission of portions that would result in a charge, request the remaining free data, and require cost omissions to be documented distinctly from legal withholding and missing data. If nothing can be supplied free, the agency SHALL be asked to notify the requester without incurring charges.

#### Scenario: A requested dataset would incur a charge

- **WHEN** producing a requested portion would result in a charge
- **THEN** the request authorizes its omission, identifies it as omitted for cost with an explanation and reason reference, and asks for the remaining data that can be supplied at no cost

### Requirement: Forfeiture, animal killings, and sexual-assault kit records

The standard request, supplemental checklist, and raw request model SHALL
explicitly request civil asset forfeiture records; killings of animals,
including dogs, by law-enforcement personnel; and sexual-assault kit inventory,
tracking, custody, submission, processing, testing, status history, and
disposition records.

#### Scenario: Generate the expanded request

- **WHEN** the provider document is regenerated
- **THEN** all three categories appear in the standard request and supplemental
  checklist, with corresponding detail in the raw model and unchanged no-cost
  and redaction terms

### Requirement: Linked records for forfeiture, animal killings, and sexual-assault kits

The model SHALL retain links to maintained source incident,
case, personnel, evidence, laboratory, and financial records where applicable.
These categories SHALL remain requests for maintained, publicly releasable
source data, not assertions of universal availability or canonical import support.

#### Scenario: Links for the expanded categories

- **WHEN** the raw request model describes forfeiture, animal-killing, or sexual-assault kit records
- **THEN** it links them to the maintained incident, case, personnel, evidence, laboratory, and financial records where applicable
- **AND** it requests them as maintained, publicly releasable data without asserting they are universally available or imported

### Requirement: Simplified format omits what the Institute controls

The Simplified Export Format SHALL describe only what a provider can send. It
SHALL NOT list a field that only the Institute fills in:
`ai_complaint_summary`, `complaint_summary_unavailability`, `confidence`,
`created_by`,
`data_source_values`, `normalized_url`, `source_exclusions`,
`source_namespaces`, or `updated_by`. It SHALL NOT list the
`AgencyArrestProfile`, `DataAnnotation`, or `PersonnelPhoto` record type.

#### Scenario: A table carries Institute-controlled columns

- **WHEN** the document is generated for a table that has any of the Institute-controlled fields
- **THEN** none of those fields appears in that record type's field table
- **AND** the table's provider-supplied fields still appear

#### Scenario: The schema has Institute-produced record types

- **WHEN** the document is generated for a schema containing `agency_arrest_profile`, `data_annotation`, and `personnel_photo`
- **THEN** the document has no `AgencyArrestProfile`, `DataAnnotation`, or `PersonnelPhoto` section

### Requirement: The committed request document matches its generator

The committed document MUST equal the output of its generator for the current
migrated schema.

#### Scenario: The committed document is compared with its generator

- **WHEN** the generator runs against a database built from the migrations
- **THEN** its output equals the committed `docs/data-request-format.md`
