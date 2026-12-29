## ADDED Requirements

### Requirement: Exclusions that no licensing authority can hold

When no licensing authority in the output names the source in `source_namespaces` or `source_exclusions`, an active exclusion SHALL remove the record and its dependents, and SHALL be logged. The rule SHALL be the same for every source and every kind of record. This is the one exception to the evidence in "Active exclusion rules control evidence and dependents".

#### Scenario: One link of a case with others

- **WHEN** CourtListener's `excluded.yaml` names one `CivilCasePersonnel` record of a case that has other officer links
- **THEN** the transform leaves out that link, keeps the case and its other links, and logs the exclusion with its reason

#### Scenario: No wanted link in a case

- **WHEN** the owner wants none of the officer links of a case, and `excluded.yaml` names the `CivilCase`
- **THEN** the transform leaves out the case and its links

#### Scenario: Record not in the output

- **WHEN** an exclusion names a `CivilCase` that this acquisition does not have, and no licensing authority in the output names the source
- **THEN** it removes nothing and the transform succeeds

#### Scenario: Source with an authority

- **WHEN** a source whose licensing authority has the source in `source_namespaces` has an active exclusion
- **THEN** the exclusion is recorded on that authority, as before

#### Scenario: Authority that names the source for another record

- **WHEN** an authority has the source in `source_exclusions`, but not the excluded record, and no authority has it in `source_namespaces`
- **THEN** the transform fails, as before

### Requirement: An exclusion that matches no record is logged

For every source, when the record of an exclusion is not in the output, the log SHALL say that the exclusion matched no record. This includes an exclusion with conditions.

#### Scenario: Wrong key

- **WHEN** `excluded.yaml` names a record with a key that no record of the source has
- **THEN** the log has a line with the kind and the key that says it matched no record

## MODIFIED Requirements

### Requirement: Active exclusion rules control evidence and dependents

An exclusion without conditions SHALL retain its unconditional meaning. Reasons SHALL NOT determine lifetime or conditions. The same active rules SHALL control exclusion evidence, dependent-record removal and logging. Conditions SHALL remain workspace metadata and SHALL NOT widen the existing strict public SourceExclusions payload. Inactive rules SHALL NOT remain in generated exclusion evidence. "Exclusions that no licensing authority can hold" has the one case without evidence.

#### Scenario: Inactive rule clears earlier evidence

- **GIVEN** an earlier transform published evidence for a conditional exclusion
- **WHEN** the source value no longer matches
- **THEN** the next transform omits that rule from public exclusion evidence and active-exclusion logs
- **AND** unconditional exclusions and their dependent-record filtering remain effective

#### Scenario: Streamed source candidates and dependents

- **WHEN** a matching source candidate is emitted in a streamed artifact batch, or depends on an excluded parent
- **THEN** the shared exclusion decision removes it just as it would an inline candidate, with the same evidence ownership and logging rules
- **AND** canonical artifact IO, bounded batch processing and source identities remain intact
