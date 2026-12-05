## ADDED Requirements

### Requirement: Assignment dates hold the effective value

Intake SHALL write an assignment's effective start and end dates into `agency_personnel.start_date` and `agency_personnel.end_date`. The site SHALL NOT need `data_source_values` to find a date. When a source supplies a date only as text that cannot be parsed, the column SHALL stay null and the validation annotation SHALL keep the original text.

#### Scenario: Unparseable end date

- **WHEN** a source supplies end date text `unk`
- **THEN** `end_date` is null and an annotation records `unk`

### Requirement: Civil cases store a status

Every `civil_cases` row SHALL hold `status`, one of `Open`, `Closed` or `Unknown`. Intake SHALL set `Closed` when the source reports a termination date or a final outcome, `Open` only when the source states the case is pending, and `Unknown` otherwise.

#### Scenario: Docket with no termination and no pending statement

- **WHEN** a CourtListener docket has no termination date and the source does not state the case is pending
- **THEN** the case `status` is `Unknown`

### Requirement: Agency phone numbers store their kind

Every `agency_phone_numbers` row SHALL hold `kind`, `Phone` or `Fax`, set from the source's own label. No order or primary flag SHALL be added, because no page needs one.

#### Scenario: Fax number

- **WHEN** a source labels a number as a fax number
- **THEN** its `kind` is `Fax`

### Requirement: State and area locations store their codes and kinds

A `location_path` row with `level = 'state'` SHALL hold `state_code`, the USPS code supplied by the Census source. A row with `level = 'administrative_area'` SHALL hold `administrative_area_kind_id`, a foreign key to the manual-records table `administrative_area_kind` (`name`, `plural_name`). Other rows SHALL hold null in both columns.

#### Scenario: Louisiana parish

- **WHEN** the Census source supplies a Louisiana parish
- **THEN** its `administrative_area_kind_id` names the kind with `name` `Parish` and `plural_name` `Parishes`

#### Scenario: State row

- **WHEN** the Census source supplies Texas
- **THEN** its `state_code` is `TX`

### Requirement: Deceased personnel have a stored message

A `personnel` row with `deceased_on` or `deceased_source` SHALL hold a nonblank `deceased_message` written by intake. A database check SHALL enforce it.

#### Scenario: Death reported with a date

- **WHEN** a source reports a death on 2024-02-01
- **THEN** the row holds `deceased_message` and the site generates no notice text of its own

### Requirement: Location rows store their own URL segment

Every `location_path` row SHALL hold `segment`, its own URL segment, matching `^[a-z0-9-]+$`, derived by intake where it resolves the row's path: the resolved `path` minus the parent's path (`/` for a row with no parent). Generation SHALL fail when the path is not the parent path plus one segment. `public.assert_site_projections()` SHALL raise when a row's `path` is not its parent's `path` followed by its `segment` and `/`, or, for a row with no parent, `/` followed by its `segment` and `/`.

#### Scenario: Place row

- **WHEN** the place `/tx/dallas-county/irving/` has the parent `/tx/dallas-county/`
- **THEN** its `segment` is `irving`, and the site reads it instead of splitting the path

#### Scenario: Segment that does not match the path

- **WHEN** a row has path `/tx/dallas-county/irving/` and segment `irving-city`
- **THEN** `refresh_site_projections(as_of)` fails and names the row
