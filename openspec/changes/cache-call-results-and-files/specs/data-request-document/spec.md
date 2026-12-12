## MODIFIED Requirements

### Requirement: Simplified format omits what the Institute controls

The Simplified Export Format SHALL describe only what a provider can send. It
SHALL NOT list a field that only the Institute fills in:
`ai_complaint_summary`, `complaint_summary_unavailability`, `confidence`,
`created_by`,
`data_source_values`, `normalized_url`, `photo_id`, `source_exclusions`,
`source_namespaces`, or `updated_by`. It SHALL NOT list the
`AgencyArrestProfile`, `BinaryFile`, or `DataAnnotation` record type.

#### Scenario: A table carries Institute-controlled columns

- **WHEN** the document is generated for a table that has any of the Institute-controlled fields
- **THEN** none of those fields appears in that record type's field table
- **AND** the table's provider-supplied fields still appear

#### Scenario: The schema has Institute-produced record types

- **WHEN** the document is generated for a schema containing `agency_arrest_profile`, `binary_file`, and `data_annotation`
- **THEN** the document has no `AgencyArrestProfile`, `BinaryFile`, or `DataAnnotation` section
