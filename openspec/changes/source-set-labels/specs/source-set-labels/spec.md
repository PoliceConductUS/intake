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

### Requirement: Assignments record the days from start to license

`public.agency_personnel` SHALL have a nullable integer `days_to_license`: the entry license grant date minus the assignment start date, in whole days, set by the source. It SHALL be null when the source cannot determine it.

#### Scenario: License granted after the start

- **WHEN** a Peace Officer assignment starts 2020-01-01 and the license was first awarded 2020-02-01
- **THEN** `days_to_license` is 31

#### Scenario: License granted before the start

- **WHEN** a license was first awarded 2001-05-24 and the assignment starts 2019-10-07
- **THEN** `days_to_license` is negative and the assignment has no wait label

### Requirement: Long waits carry a label

A TCOLE or Oregon assignment whose `days_to_license` is above 30 SHALL carry `{"text": "Started <n> days before license granted", "tone": "warning", "explanation_id": ...}`, with `<n>` in `en-US` digit grouping, linked to the source's explanation of working before licensing. At 30 or below, or when null, it SHALL carry no such label.

#### Scenario: 31 days

- **WHEN** `days_to_license` is 31
- **THEN** the assignment has the label "Started 31 days before license granted"

#### Scenario: 30 days

- **WHEN** `days_to_license` is 30
- **THEN** the assignment has `labels: []`

### Requirement: TCOLE measures against the same license

TCOLE SHALL set `days_to_license` for assignments whose canonical license type is `Peace Officer`, `Jailer` or `Telecommunications Operator`, against the person's first `DATE_AWARDED` of that license, and SHALL leave it null for other license types.

#### Scenario: Other license type

- **WHEN** an assignment's license is a Supervision Officer Firearms Certificate
- **THEN** `days_to_license` is null

### Requirement: Oregon measures against the Basic certification of the job type

Oregon SHALL take the job type from the linked certification name without its last word when that word is `Basic`, `Intermediate`, `Advanced`, `Supervisory`, `Management` or `Executive`, and SHALL measure `days_to_license` against the person's first award of `<job type> Basic`.

#### Scenario: Linked to a higher level

- **WHEN** an assignment starting 2018-03-01 links to `Police Officer Advanced` and the person's `Police Officer Basic` was first awarded 2019-06-01
- **THEN** `days_to_license` is 457

#### Scenario: No Basic certification of that type

- **WHEN** the person holds no Basic certification of the job type
- **THEN** `days_to_license` is null

### Requirement: TCOLE labels Administrative Hold as an adverse action

TCOLE SHALL emit `[{"text": "Adverse Action", "tone": "warning"}]` on a `LicenseAction` whose trimmed action text is in `ADVERSE_ACTION_TEXTS`, which holds `Administrative Hold`, and `[]` on every other `LicenseAction`.

#### Scenario: Administrative Hold

- **WHEN** a TCOLE action row has `LICENSE_ACTION` `Administrative Hold`
- **THEN** the emitted `LicenseAction` has the "Adverse Action" warning label

### Requirement: Agency hire-to-license summary

`site_agency_license_wait` SHALL hold, per agency page and entry license, the count of assignments with a non-null `days_to_license`, the count with `days_to_license <= 0`, and the minimum, first quartile, median, third quartile and maximum of `days_to_license` over assignments with `days_to_license > 0`.

#### Scenario: Summary values

- **WHEN** an agency has Peace Officer assignments with `days_to_license` -100, 10, 20, 30, 40 and 50
- **THEN** its row has 6 assignments, 1 licensed at start, minimum 10, median 30 and maximum 50
