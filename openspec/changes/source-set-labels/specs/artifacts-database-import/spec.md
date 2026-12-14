## ADDED Requirements

### Requirement: Corrections to values intake fills in are not public annotations

A source-property correction to `latitude`, `longitude`, `parent_federal_agency_id` or `location_path_id` SHALL apply like any other correction but SHALL NOT write a `correction` annotation: sources generally do not publish these values, so the correction fixes intake's work. Its `PropertyCorrection` record keeps the history. A correction to any other property SHALL write one `correction` annotation per corrected property.

#### Scenario: A geocode correction adds no data note

- **WHEN** a correction sets an agency's `latitude` and `longitude` that the source left blank
- **THEN** the agency row has the corrected coordinates
- **AND** no `correction` annotation is written for `latitude` or `longitude`
- **AND** an earlier active `correction` annotation for either field is resolved on the next generate

#### Scenario: A correction to a published value stays a data note

- **WHEN** a correction replaces an agency name the source published
- **THEN** a `correction` annotation records the published value, the replacement and the message
