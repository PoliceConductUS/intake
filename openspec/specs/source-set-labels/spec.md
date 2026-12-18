# source-set-labels Specification

## Purpose

Each source sets the labels on the records it writes, such as whether a license action is adverse, and writes the explanations for the authority it describes. The website shows these labels and decides none of them.

## Requirements

### Requirement: License actions and assignments store source-set labels

`public.license_action` and `public.agency_personnel` SHALL each have a column `labels jsonb not null` satisfying `public.labels_valid(labels)`: a JSON array of objects with a non-blank string `text`, `tone` equal to `warning`, an optional non-blank string `explanation_id`, and no other keys. Existing rows receive `[]` during migration; new rows MUST supply `labels` explicitly.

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

### Requirement: Every licensing authority action is a license action

Every source, in every state, that records an action a licensing authority took on a person's license SHALL write it as a `LicenseAction` on that license. License action details (`case_number`, `document_url`, `end_date`, `allegation`, `violation`, `finding`, `chief_action`, `sanction`) SHALL be stored on the action when the source has them. No other table SHALL hold licensing authority actions.

#### Scenario: Minnesota Revocation Order

- **WHEN** Minnesota POST publishes a Revocation Order effective 2021-03-11 for an officer holding one Minnesota license
- **THEN** a `license_action` on that license has `action` `Revocation Order`, `action_date` 2021-03-11, the license action details, and the label "Adverse Action"

### Requirement: Sources label adverse actions by their own action text

Each source SHALL label an action "Adverse Action" exactly when its trimmed action text is in that source's adverse list (`design.md`, "Labels").

#### Scenario: Texas reprimand

- **WHEN** TCOLE records `1st Reprimand`
- **THEN** the action carries `{text: "Adverse Action", tone: "warning"}`

#### Scenario: Oregon lapse

- **WHEN** Oregon DPSST records `Lapsed`
- **THEN** the action carries `labels: []`

### Requirement: A shared document link keeps the title and date of its own license action

When several Minnesota license actions point at one document URL, the coverage link SHALL take its title and date from the license action whose case number is printed in the document as a whole token, not as the start of a longer number, and every other license action pointing at it SHALL get no `document_url` and a `document-belongs-to-another-license-action` finding on the licensing authority.

#### Scenario: Repeated generate

- **WHEN** Minnesota is generated twice with no source change
- **THEN** the second generate is empty

#### Scenario: Case number inside a longer number

- **WHEN** a document prints "PB20-1-091" and a license action citing it has case number "PB20-1-09"
- **THEN** the case number does not match the document

### Requirement: A shared document that could not be downloaded does not stop the transform

When Minnesota license actions with different case numbers cite one document that could not be downloaded, the transform SHALL NOT fail. Every citing license action SHALL get no `document_url` and a `license-action-document-unavailable` finding whose message gives the download failure reason.

#### Scenario: Shared document that could not be downloaded

- **WHEN** license actions with case numbers PB20-1-09 and PB20-1-10 cite one document URL and the state's site returned 404 for it
- **THEN** the transform does not fail, neither license action has a `document_url`, and each carries a `license-action-document-unavailable` finding
- **AND** the finding for PB20-1-09 reads "The document for the license action in case PB20-1-09 could not be downloaded from the state's site (the site returned 404), so its details are not shown."

### Requirement: A license action on several licenses of one person counts once

`adverse_action_count` in `site_personnel_page` and `site_licensing_authority_page`, `license_action_count` in `site_licensing_authority_page` and `record_count` in `site_licensing_authority_count` SHALL count a license action with a case number once per person: its copies on the person's licenses match in every published field (action, dates, case number, document and decision details). Each license's history SHALL still show the license action.

#### Scenario: Minnesota officer with two licenses

- **WHEN** Minnesota POST publishes one Revocation Order for an officer holding two Minnesota licenses, and the transform writes it as a `license_action` on each license
- **THEN** the officer's `adverse_action_count` is 1, and the authority's `adverse_action_count`, `license_action_count` and `record_count` include it once
- **AND** each license's history shows the Revocation Order

### Requirement: The licensing authority lists a license action once

The view `public.site_licensing_authority_license_action` SHALL have one row per license action with a case number, document or decision detail, taken once per person: its copies on the person's licenses match in every published field (action, dates, case number, document and decision details), with `license_types text[]` listing the licenses it is on.

#### Scenario: One row for a license action on two licenses

- **WHEN** Minnesota POST publishes one Revocation Order for an officer holding two Minnesota licenses
- **THEN** `site_licensing_authority_license_action` has one row for it whose `license_types` lists both licenses

### Requirement: License action details reject only blank text

The check `license_action_details_not_blank` SHALL reject a license action detail column (`case_number`, `document_url`, `allegation`, `violation`, `finding`, `chief_action`, `sanction`) that is set to blank text, and SHALL accept text with leading or trailing spaces.

#### Scenario: Blank text

- **WHEN** a `license_action` row is written with `allegation` set to `'   '`
- **THEN** the write fails on `license_action_details_not_blank`

#### Scenario: Text with a trailing space

- **WHEN** a `license_action` row is written with `allegation` set to `'Theft '`
- **THEN** the row is stored with that text
