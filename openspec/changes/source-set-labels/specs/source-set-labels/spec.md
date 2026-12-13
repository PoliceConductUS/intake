## ADDED Requirements

### Requirement: License actions and assignments store source-set labels

`public.license_action` and `public.agency_personnel` SHALL each have a column `labels jsonb not null default '[]'` satisfying `public.labels_valid(labels)`: a JSON array of objects with a non-blank string `text`, `tone` equal to `warning`, an optional non-blank string `explanation_id`, and no other keys.

#### Scenario: Valid labels

- **WHEN** a row is written with `labels` `[{"text": "Adverse Action", "tone": "warning"}]`
- **THEN** the write succeeds

#### Scenario: Invalid labels

- **WHEN** a row is written with a label whose `text` is blank, whose `tone` is not `warning`, or that has an unknown key
- **THEN** the database rejects the write

### Requirement: A source sets and removes its own labels

Every source that writes `LicenseAction` or `AgencyPersonnel` records SHALL emit `labels` on every such record: the labels it sets, in a fixed order, or `[]`. A label SHALL be removed only by the source emitting the record without it.

#### Scenario: Label removed by the source

- **WHEN** a source emitted a record with a label and its next transform emits the record with `labels: []`
- **THEN** `data generate` writes `labels` as `[]`

#### Scenario: Repeated generate

- **WHEN** a source's transform runs twice on the same acquired files
- **THEN** the second `data generate` gives an empty diff

### Requirement: A label links to an explanation by source name

A label's `explanation_id` SHALL be written by the source as the explanation's source name and resolved to the canonical `LicensingAuthorityExplanation` ID before the database write. An unresolvable name SHALL fail the import.

#### Scenario: Unknown explanation

- **WHEN** a source emits a label whose `explanation_id` names no explanation in its namespace
- **THEN** the import fails naming the record and the source name

### Requirement: Licensing authorities carry explanations written by their source

`public.licensing_authority_explanation` SHALL hold explanations, each with a licensing authority, heading, markdown body, a non-empty list of `{citation, url}` citations and a sort order unique within the authority. The source that writes a licensing authority record SHALL write its explanations. `site_licensing_authority_page` SHALL carry the authority's explanations in sort order.

#### Scenario: TCOLE explanation

- **WHEN** the TCOLE source runs
- **THEN** the TCOLE licensing authority has an explanation of working before licensing whose citations link to the Texas Occupations Code sections it cites

### Requirement: Long waits carry a label

A TCOLE or Oregon assignment that started more than 30 days before the grant of its entry license SHALL carry `{"text": "Started <n> days before license granted", "tone": "warning", "explanation_id": ...}`, with `<n>` the whole days in `en-US` digit grouping, linked to the source's explanation of working before licensing. Otherwise it SHALL carry no such label. The number of days SHALL NOT be stored anywhere but the label text.

#### Scenario: 31 days

- **WHEN** a Peace Officer assignment starts 2020-01-01 and the license was first awarded 2020-02-01
- **THEN** the assignment has the label "Started 31 days before license granted"

#### Scenario: 30 days

- **WHEN** a Peace Officer assignment starts 2020-01-01 and the license was first awarded 2020-01-31
- **THEN** the assignment has `labels: []`

#### Scenario: License granted before the start

- **WHEN** a license was first awarded 2001-05-24 and the assignment starts 2019-10-07
- **THEN** the assignment has `labels: []`

### Requirement: TCOLE measures against the same license

TCOLE SHALL measure the wait only for assignments whose canonical license type is `Peace Officer`, `Jailer` or `Telecommunications Operator`, against the person's first `DATE_AWARDED` of that license.

#### Scenario: Other license type

- **WHEN** an assignment's license is a Supervision Officer Firearms Certificate that was first awarded 200 days after the start
- **THEN** the assignment has `labels: []`

### Requirement: Oregon measures against the Basic certification of the job type

Oregon SHALL take the job type from the linked certification name without its last word when that word is `Basic`, `Intermediate`, `Advanced`, `Supervisory`, `Management` or `Executive`, and SHALL measure the wait against the person's first award of `<job type> Basic`.

#### Scenario: Linked to a higher level

- **WHEN** an assignment starting 2018-03-01 links to `Police Officer Advanced` and the person's `Police Officer Basic` was first awarded 2019-06-01
- **THEN** the assignment has the label "Started 457 days before license granted"

#### Scenario: No Basic certification of that type

- **WHEN** the person holds no Basic certification of the job type
- **THEN** the assignment has `labels: []`

### Requirement: TCOLE labels Administrative Hold as an adverse action

TCOLE SHALL emit `[{"text": "Adverse Action", "tone": "warning"}]` on a `LicenseAction` whose trimmed action text is in `ADVERSE_ACTION_TEXTS`, which holds `Administrative Hold`, and `[]` on every other `LicenseAction`.

#### Scenario: Administrative Hold

- **WHEN** a TCOLE action row has `LICENSE_ACTION` `Administrative Hold`
- **THEN** the emitted `LicenseAction` has the "Adverse Action" warning label
