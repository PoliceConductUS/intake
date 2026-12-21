## ADDED Requirements

### Requirement: Public counts are defined by database views

Every count the site shows SHALL come from one of these views: `site_agency_count`, `site_location_count`, `site_personnel_count`, `site_personnel_state_count`, `site_federal_agency_count`, `site_licensing_authority_count`, and the counts computed in `site_agency_page` and `site_personnel_page`. Every count SHALL be a count of distinct records. Employment status in these views SHALL come from `site_agency_personnel_employment`.

#### Scenario: Same count on two pages

- **WHEN** an agency's current staff count appears on its agency page and on its place page
- **THEN** both come from `site_agency_count.current_personnel_count`

### Requirement: Staff counts use employment status

A current staff count SHALL count distinct `personnel_id` values with an `agency_personnel` row whose `site_agency_personnel_employment.employment_status` is `Current`. A location's count SHALL count each person once across all agencies within it. `site_agency_count` SHALL also give `current_assignment_count`, the number of `Current` `agency_personnel` rows.

#### Scenario: Person at two agencies in one place

- **WHEN** one person has `Current` assignments at two agencies in the same place
- **THEN** each agency counts the person once and the place counts the person once

#### Scenario: Agency count with two current rows for one person

- **WHEN** one person has two `Current` `agency_personnel` rows at the same agency
- **THEN** that agency's `current_assignment_count` is 2 and its `current_personnel_count` is 1

### Requirement: Agency staff counts count distinct people

`site_agency_count` SHALL count each person once per agency in `personnel_count`, and in exactly one of `current_personnel_count`, `unknown_personnel_count` and `former_personnel_count`. A person's status at an agency SHALL be the first of `Current`, `Unknown`, `Former` that any of the person's `agency_personnel` rows at that agency has. The agency page and the agency roster SHALL show these counts.

#### Scenario: Person with a former row and an uncertain row at one agency

- **WHEN** one person has a `Former` row and an `Unknown` row at the same agency, and no `Current` row there
- **THEN** that agency's `personnel_count` is 1, its `unknown_personnel_count` is 1 and its `former_personnel_count` is 0

### Requirement: The personnel state map counts a person in each state of a Current row

`site_personnel_state_count.listed_personnel_count` SHALL count each person `site_personnel_listing` lists once in each state where the person has a `Current` row at an agency in `reached_record` with `published` true (`publish-from-selected-agencies`).

#### Scenario: Person with current rows in two states

- **WHEN** a person has a `Current` row at a selected Texas agency and a `Current` row at a selected Oklahoma agency
- **THEN** the person counts once under Texas and once under Oklahoma

### Requirement: Civil case counts follow the scope rules

`site_personnel_count.civil_case_count` SHALL count cases linked to any of the person's `agency_personnel` rows. `site_agency_page.civil_case_count` SHALL count cases linked to that agency's own `agency_personnel` rows only. `site_location_count.civil_case_count` SHALL count cases linked to the `agency_personnel` rows of every agency located within the location through `site_location_ancestor`. No count SHALL use `civil_cases.location_path_id`.

#### Scenario: Case from another agency_personnel row

- **WHEN** a case links a person's assignment at agency B and the person also works at agency A
- **THEN** agency A's civil case count does not include the case

### Requirement: Report, discipline and license counts come from stored links

Report counts SHALL count distinct `reviews` linked through `review_personnel` to the agency's `agency_personnel` rows for an agency and by `reviews.location_path_id` within a location. Discipline counts SHALL count distinct `discipline` rows from any source. License action discipline counts SHALL count license actions whose type has category `discipline`.

#### Scenario: Discipline from two sources

- **WHEN** a person has one discipline row from MN POST and one from a curated source
- **THEN** `site_personnel_page.discipline_count` is 2
