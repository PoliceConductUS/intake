## ADDED Requirements

### Requirement: License actions and assignments store source-set labels

`public.license_action` and `public.agency_personnel` SHALL each have a column `labels jsonb not null default '[]'`. Every value SHALL satisfy `public.labels_valid(labels)`: a JSON array whose elements are objects with exactly the keys `text` and `tone`, where `text` is a string that is not blank after trimming and `tone` is `warning`.

#### Scenario: Valid labels

- **WHEN** a row is written with `labels` `[{"text": "Adverse Action", "tone": "warning"}]`
- **THEN** the write succeeds

#### Scenario: Invalid labels

- **WHEN** a row is written with `labels` holding an element with a blank `text`, a `tone` other than `warning`, a missing key or an extra key
- **THEN** the database rejects the write

### Requirement: A source sets and removes its own labels

Every source that writes `LicenseAction` or `AgencyPersonnel` records SHALL emit `labels` on every such record: the labels the source sets, in a fixed order, or `[]`. A label SHALL be removed only by the source emitting the record without it. No table or list outside the source SHALL decide labels.

#### Scenario: Label removed by the source

- **WHEN** a source emitted a record with a label and its next transform emits the record with `labels: []`
- **THEN** `data generate` writes `labels` as `[]`

#### Scenario: Repeated generate

- **WHEN** a source's transform runs twice on the same acquired files
- **THEN** the second `data generate` gives an empty diff for `labels`

### Requirement: TCOLE labels Administrative Hold as an adverse action

The TCOLE source SHALL emit `[{"text": "Adverse Action", "tone": "warning"}]` on a `LicenseAction` whose trimmed action text is in `ADVERSE_ACTION_TEXTS`, which holds `Administrative Hold`, and `[]` on every other `LicenseAction`.

#### Scenario: Administrative Hold

- **WHEN** a TCOLE license action row has `LICENSE_ACTION` `Administrative Hold`
- **THEN** the emitted `LicenseAction` has the "Adverse Action" warning label

#### Scenario: Other action

- **WHEN** a TCOLE license action row has `LICENSE_ACTION` `Granted`
- **THEN** the emitted `LicenseAction` has `labels: []`

### Requirement: TCOLE labels assignments that started long before the license

For a TCOLE assignment whose canonical license type is `Peace Officer`, `Jailer` or `Telecommunications Operator`, the source SHALL emit `[{"text": "Started <n> days before license granted", "tone": "warning"}]` when the person's first `DATE_AWARDED` for that license is more than 30 days after the assignment's `ST_DATE`, with `<n>` the whole number of days in `en-US` digit grouping. Otherwise the assignment SHALL have `labels: []`.

#### Scenario: 31 days

- **WHEN** a Peace Officer assignment starts 2020-01-01 and the license was first awarded 2020-02-01
- **THEN** the assignment has the label "Started 31 days before license granted"

#### Scenario: 30 days

- **WHEN** a Peace Officer assignment starts 2020-01-01 and the license was first awarded 2020-01-31
- **THEN** the assignment has `labels: []`

#### Scenario: License before the assignment

- **WHEN** a license was first awarded 2001-05-24 and the assignment starts 2019-10-07
- **THEN** the assignment has `labels: []`

#### Scenario: Other license type

- **WHEN** a Supervision Officer Firearms Certificate assignment starts 200 days before the certificate's first award
- **THEN** the assignment has `labels: []`

### Requirement: Licensing authorities store hiring rules set by their source

`public.licensing_authority` SHALL have a column `rules jsonb not null default '[]'` whose value satisfies `public.authority_rules_valid(rules)`: a JSON array of objects with exactly the keys `text`, `citation` and `url`, each a non-blank string, `url` starting with `https://`. The source that writes the authority record SHALL set `rules`.

#### Scenario: TCOLE rules

- **WHEN** the TCOLE source runs
- **THEN** the TCOLE authority record has a rule for each of Tex. Occ. Code § 1701.301, § 1701.310 and § 1701.405, each linking to its page on `statutes.capitol.texas.gov`

### Requirement: The licensing authority page counts labeled assignments

`site_licensing_authority_page` SHALL carry `rules` and `labeled_assignment_count`: the number of `agency_personnel` rows with non-empty `labels` whose license belongs to the authority.

#### Scenario: Labeled assignment count

- **WHEN** an authority has 3 assignments with a label and 5 without
- **THEN** its `site_licensing_authority_page` row has `labeled_assignment_count` 3

### Requirement: Oregon job type of an assignment

The job type of an Oregon DPSST assignment SHALL be its linked certification name without the last word when that word is `Basic`, `Intermediate`, `Advanced`, `Supervisory`, `Management` or `Executive`.

#### Scenario: Job type

- **WHEN** an assignment links to `Corrections Officer Supervisory`
- **THEN** its job type is `Corrections Officer`

### Requirement: Oregon labels assignments that started long before Basic certification

The Oregon source SHALL emit the "Started <n> days before license granted" warning label on an assignment when the person's first award of `<job type> Basic` is more than 30 days after the assignment's `start_date`, and `labels: []` otherwise, including when the person holds no Basic certification of that type.

#### Scenario: Linked to a higher level

- **WHEN** an assignment starting 2018-03-01 links to `Police Officer Advanced` and the person's `Police Officer Basic` was first awarded 2019-06-01
- **THEN** the assignment has the label "Started 457 days before license granted"

#### Scenario: No Basic certification of that type

- **WHEN** an assignment links to `Instructor` and the person holds no `Instructor Basic`
- **THEN** the assignment has `labels: []`
