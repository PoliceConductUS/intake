## ADDED Requirements

### Requirement: Personnel training routes have page_path rows

`page_path` SHALL have a `topic` row at `/personnel/{slug}/training/`, with the person row's `entity_kind`, `entity_id`, `state_path`, `state_code` and `status`, for each person in `reached_record` with at least one `personnel_education` row. A person with no `personnel_education` row, or outside `reached_record`, SHALL have no `training/` row. Its `lastmod` SHALL be the latest of the person row's `lastmod` and the `updated_at` and `created_at` of the person's `personnel_education` rows.

#### Scenario: Person with courses

- **WHEN** a published person has `personnel_education` rows
- **THEN** `page_path` has a `topic` row with `status` `published` at that person's path plus `training/`

#### Scenario: Course changed after the person

- **WHEN** the newest `updated_at` or `created_at` of a person's `personnel_education` rows is later than the person row's `lastmod`
- **THEN** the person's `training/` row has the newest `updated_at` or `created_at` as its `lastmod`, and the person row's `lastmod` is unchanged

#### Scenario: Person with courses and no published reports or cases

- **WHEN** a published person has `personnel_education` rows and no published review or civil case
- **THEN** the person's `training/` row has `status` `published`

#### Scenario: Person with no courses

- **WHEN** a published person has no `personnel_education` row
- **THEN** `page_path` has no `training/` row for that person

#### Scenario: Aged-out person with courses

- **WHEN** a person whose page has `status` `aged_out` has `personnel_education` rows
- **THEN** the person's `training/` row has `status` `aged_out`

#### Scenario: Person outside reached_record with courses

- **WHEN** a person not in `reached_record` has `personnel_education` rows
- **THEN** `page_path` has no `training/` row for that person

### Requirement: site_topic_page counts a person's courses

`site_topic_page` SHALL hold each personnel `training/` row of `page_path` with `status` `published`, with `topic` `training`, `scope_kind` `personnel`, `scope_path` the person's path, and `record_count` the integer number of that person's `personnel_education` rows.

#### Scenario: Count of courses

- **WHEN** a published person has 120 `personnel_education` rows
- **THEN** their `training` row in `site_topic_page` has `record_count` 120

#### Scenario: No courses

- **WHEN** a published person has no `personnel_education` row
- **THEN** `site_topic_page` has no `training` row for that person

#### Scenario: Aged-out person

- **WHEN** a person's `training/` row in `page_path` has `status` `aged_out`
- **THEN** `site_topic_page` has no row for it

## MODIFIED Requirements

### Requirement: List routes have page_path rows

`page_path` SHALL have one row per list route of design §"Routes" whose owner has a `page_path` row and whose list has rows, reading "reached" as in `reached_record`. Its `status` SHALL be `published` only when the owner is `published` and the list as a published page shows it has a row. Exception: a personnel `training/` row counts every `personnel_education` row and takes the person's `status`.

#### Scenario: List that a published page shows empty

- **WHEN** case X links published agency A elsewhere and aged-out agency B at place Q, and Q is published only through agency C, which has no cases
- **THEN** `Q/civil-cases/` has `status` `aged_out`
