## MODIFIED Requirements

### Requirement: Agency retains optional source-reported status and date

Agency records SHALL support nullable text status and nullable date status_date. A supplied status SHALL be nonblank. Canonical artifacts and create/update contracts SHALL expose these fields. Sources that omit either field SHALL retain the existing absent-field update behavior. A known status SHALL NOT require a known status_date.

#### Scenario: Status with unknown official date

- **WHEN** an agency has source status INACTIVE and no supplied status date
- **THEN** intake stores Inactive with a correction annotation holding INACTIVE, and null status_date

#### Scenario: Nullable fields on existing records

- **WHEN** the migration runs against existing agency rows
- **THEN** both new columns are null without changing other columns or record identities

### Requirement: TCOLE preserves reported agency status

TCOLE SHALL map STATUS to agency status and DATE_OFFICIAL to status_date. Absent dates SHALL be null. A DATE_OFFICIAL that is not a real calendar date after 1900-01-01 SHALL be null, including the number 0 or 1 in a date cell, a day that does not exist, and text. DATE_OFFICIAL SHALL be read as the date the current status became official. The stored status SHALL be the standardized word for the reported STATUS. It SHALL NOT change agency inclusion rules or derive status from assignments.

#### Scenario: Inactive department with an open assignment

- **WHEN** a valid department reports INACTIVE, DATE_OFFICIAL 2004-01-07, and a qualifying open assignment
- **THEN** its agency remains eligible and carries status Inactive and status_date 2004-01-07

#### Scenario: Status-only update

- **WHEN** intake applies a source update that changes status and status_date
- **THEN** those values are persisted through the existing mutation pipeline without changing the agency ID, slug, or unrelated fields

#### Scenario: Missing date written as the number 1

- **WHEN** a department's DATE_OFFICIAL cell holds the number 1 in a date format, which reads as 1899-12-31
- **THEN** its agency carries a null status_date

#### Scenario: Text in the date column

- **WHEN** a department's DATE_OFFICIAL holds text that is not a date
- **THEN** its agency carries a null status_date and the transform continues

## ADDED Requirements

### Requirement: A stored agency status is a standardized word

A stored status SHALL be a standardized word from the standard-value manual records; the source text SHALL be kept in the correction annotation and in `data_source_values`.

#### Scenario: Source status text

- **WHEN** an agency has source status INACTIVE
- **THEN** intake stores Inactive, and keeps INACTIVE in the correction annotation and in `data_source_values`
