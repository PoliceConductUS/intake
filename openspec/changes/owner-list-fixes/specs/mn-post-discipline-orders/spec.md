## ADDED Requirements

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
