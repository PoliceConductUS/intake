# officer-matching Specification

## Purpose

Define how sources match officers to existing records: which saved cases the clearinghouse filing date check covers, and the shape and fields of submission officer entries.

## Requirements

### Requirement: Clearinghouse filing date is checked on saved cases only

The Clearinghouse transform SHALL check a case's `filing_date` and `filing_year` against the acquire's case shape only for a case that is saved: one written into the transform output as a civil case (ruling E; owner, 2026-12-22). A filing date or year of the wrong type is never read as no filing date. Every other field the transform reads SHALL still be checked for every case.

#### Scenario: Saved case with a filing date of the wrong type

- **WHEN** a Clearinghouse case that links an officer and has a title has a filing date that is a number, or a filing year that is text
- **THEN** the transform throws, naming the file, the case's position, its ID and the wrong value (invariant broken)

#### Scenario: Case that is not saved with a filing date of the wrong type

- **WHEN** a Clearinghouse case names no officer, links no officer, does not name the agency, is in the file of an agency whose name has no distinctive word, or links an officer but has no title, and has a filing date that is a number or a filing year that is text
- **THEN** the case is left out for that reason (a case with no title is reported as before), no civil case is written for it, and the transform does not throw

#### Scenario: Wrong-type filing date on a case that reaches officer matching

- **WHEN** a Clearinghouse case that names the agency has a filing date or filing year of the wrong type
- **THEN** the transform logs `net/clearinghouse/api: case <ID> has a <field> of the wrong type (<value as JSON>), so officer matching does not use it.`, and officer matching runs without that value

### Requirement: Submission officer keys have one shape

A submission's flat officer keys SHALL have the shape `officers[N][field]`, with `N` a number with no leading zero and `field` one the officer schema reads: `name`, `badge` or `department`. Any other `officers[` key SHALL stop the transform, where submissions are read, and never be dropped (owner, 2026-12-22: stop on invalid input).

#### Scenario: Officer key with another shape

- **WHEN** a submission has the key `officers[0][first_name]` or `officers[0]`
- **THEN** the transform throws `org/policeconduct/submissions: submission <ID> has an officers[0] key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.`

#### Scenario: Officer key whose index cannot be read

- **WHEN** a submission has the key `officers[a][name]` or `officers[00][name]`
- **THEN** the transform throws `org/policeconduct/submissions: submission <ID> has an officers key that is not officers[N][name], officers[N][badge] or officers[N][department], so its officers cannot be read.`

### Requirement: Submission officer entries have only the fields the source reads

An entry of a submission's `officers` list SHALL have only `name`, `badge` and `department`. Any other field, such as `traits`, SHALL stop the transform, naming the file (owner, 2026-12-22: there are no traits).

#### Scenario: Officer entry with a traits field

- **WHEN** a submission's `officers` list has an entry with a `traits` field
- **THEN** the transform throws `org/policeconduct/submissions: <file> is not a valid reportNew submission: <problems>`

### Requirement: Submission errors may hold submitter text

The submissions transform's errors and log lines MAY hold submitter text, such as a date or a department as typed (owner, 2026-12-22; this replaces the rule that only three errors hold it). Submitter PII SHALL still never persist.

#### Scenario: Department not found

- **WHEN** a submission entry's department cannot be found
- **THEN** the transform stops with an error that holds the department as typed
