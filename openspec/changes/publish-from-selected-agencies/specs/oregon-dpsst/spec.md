## MODIFIED Requirements

### Requirement: Deterministic source identities and truthful assignments

The transform SHALL emit existing import kinds only. DPSST numbers identify people,
agency codes identify agencies, and person plus agency plus actual hire date identify
employment episodes. Rank changes SHALL NOT create another employment episode.
A Hired or Transfered event opens an employment period. Provisionally, an Active event opens a period when none is open and otherwise updates the title without changing the start date. Explicit separation events close the period.
Events such as leave, promotion and reclassification SHALL NOT fabricate hire dates.
An episode without an explicit separation SHALL be emitted with no end date whatever
the affiliation's `active`, with `reported_employment` `employed` when the affiliation
is active and `not_employed` when it is inactive. Ambiguous and untitled periods,
ambiguous duplicate hires, contradictory dates and unknown actions SHALL be reported
rather than resolved using guessed dates. Incomplete episodes remain in raw evidence.

#### Scenario: Rehire

- **WHEN** an officer is hired, separates, and is rehired at the same agency
- **THEN** emit two stable assignments keyed by their respective hire dates.

#### Scenario: Status change

- **WHEN** an officer is promoted
- **THEN** preserve the AgencyPersonnel identity and do not treat that event
  date as a hire or separation date.

#### Scenario: Inactive affiliation with no separation

- **WHEN** an officer's episode has no separation event and the affiliation is Inactive
- **THEN** the transform emits the AgencyPersonnel row with no end date and `reported_employment` `not_employed`

#### Scenario: Active affiliation with no separation

- **WHEN** an officer's episode has no separation event and the affiliation is Active
- **THEN** the transform emits the AgencyPersonnel row with no end date and `reported_employment` `employed`

### Requirement: AgencyPersonnel represents active service

AgencyPersonnel SHALL represent a period of service at the named agency, not uninterrupted employment. The source SHALL translate LOA, Mil-LOA, and LveNonCert as end actions and Return LOA and Retrn MLOA as start actions. Root intake SHALL close active AgencyPersonnel on the leave date and start new AgencyPersonnel on the return date. A subsequent separation while already inactive SHALL NOT extend the preceding active period or require another hire. A period with no separation SHALL be emitted with no end date whatever the affiliation's `active`, and its `reported_employment` SHALL state whether the affiliation is active.

#### Scenario: Transfer during leave and later return

- **GIVEN** Coffee Creek LOA on 2017-01-17 and DOC-Transf on 2017-08-21
- **THEN** Coffee Creek active service ends 2017-01-17
- **WHEN** Santiam has Return LOA on 2017-08-22, LOA on 2019-10-29, Return LOA on 2020-05-18, and Retired on 2026-01-30
- **THEN** Santiam has separate AgencyPersonnel records for 2017-08-22 through 2019-10-29 and 2020-05-18 through 2026-01-30

### Requirement: Reconstruct service only for available agencies

Employment history for an agency absent from emitted Agency records SHALL NOT enter AgencyPersonnel reconstruction. The transform SHALL report the missing agency and count of retained source rows per Personnel and source agency name. Raw history SHALL remain unchanged. Reconstruction issues for available agency history SHALL remain visible, and the checks that report ambiguous and untitled periods SHALL remain in place.

#### Scenario: Out-of-state history without an identified agency

- **WHEN** Personnel has Out of State Employment history without an emitted Agency and service at an available named agency
- **THEN** only history for the available named agency enters AgencyPersonnel reconstruction
- **AND** the out-of-state history produces a missing-agency omission with its source-row count, rather than artificial hire, promotion, or separation matching issues

## ADDED Requirements

### Requirement: Oregon emits every valid agency

The transform SHALL emit every valid Oregon agency and its phone numbers, whether or not any AgencyPersonnel row references it.

#### Scenario: Agency with no retained employment

- **WHEN** an agency has no AgencyPersonnel row after reconstruction
- **THEN** the agency and its phone record are emitted
