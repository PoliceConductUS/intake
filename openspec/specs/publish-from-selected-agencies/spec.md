# publish-from-selected-agencies Specification

## Purpose

Import keeps every valid record. Each site refresh selects the agencies the site shows: an agency with a `Current` assignment, or a `Former` one that ended within the state's Section 1983 filing period, plus every federal office.

## Requirements

### Requirement: Sources record reported employment

`agency_personnel.reported_employment` SHALL be nullable with values `employed` or `not_employed`, set only by a source that states directly whether the person works at the agency. Null SHALL mean the source does not say.

#### Scenario: TCOLE says nothing

- **WHEN** TCOLE emits an assignment
- **THEN** its `reported_employment` is null

### Requirement: Employment dates resolve from stored or source values

Start and end SHALL each resolve to the stored column, or, when it is null, to `data_source_values -> '<column>' ->> 'effective_value'`. A value SHALL be absent when both are null, valid when it matches `^\d{4}-\d{2}-\d{2}$` and `pg_input_is_valid` accepts it, and invalid otherwise. `public.employment_end(ap agency_personnel)` SHALL return the resolved end, or null when it is absent or invalid.

#### Scenario: Fallback to source values

- **WHEN** `end_date` is null and `data_source_values -> 'end_date' ->> 'effective_value'` is `2021-05-01`
- **THEN** `employment_end` is 2021-05-01

#### Scenario: Invalid calendar date

- **WHEN** the resolved end is `2024-02-30`
- **THEN** `employment_end` is null

### Requirement: Employment status has one definition

`public.employment_status(ap agency_personnel, as_of date)` SHALL be the only definition of employment status, and `site_agency_personnel_employment` SHALL call it with `site_refresh.as_of`. With a start absent or on or before as-of, and an end (when both exist) on or after the start: an end before as-of SHALL be `Former`, an end on or after as-of `Current`, and an absent end `Former` with `not_employed`, otherwise `Current`. Every other row SHALL be `Unknown`.

#### Scenario: End date wins over reported employment

- **WHEN** a row has `end_date` 2020-01-01, `reported_employment` `employed`, and as-of 2026-12-03
- **THEN** `employment_status` is `Former`

#### Scenario: End on or after as-of

- **WHEN** a row has start 2020-01-01 and end 2026-12-03, and as-of is 2026-12-03
- **THEN** `employment_status` is `Current`

#### Scenario: Inactive with no end

- **WHEN** a row has no end and `reported_employment` `not_employed`
- **THEN** `employment_status` is `Former` and `employment_end` is null

#### Scenario: Open row with no report

- **WHEN** a row has no end and `reported_employment` null
- **THEN** `employment_status` is `Current`

#### Scenario: Invalid dates

- **WHEN** a row's end is `2024-02-30`, its start is invalid, its start is after as-of, or its end is before its start
- **THEN** `employment_status` is `Unknown`

### Requirement: State filing periods are stored per state

`public.state_filing_period(location_path_id text primary key references location_path, years integer not null check (years > 0), citation text not null)` SHALL hold at most one row per state, and each row's `location_path_id` SHALL be a `location_path` of level `state`.

#### Scenario: Texas filing period

- **WHEN** the manual source holds `{location_path_id: "/tx/", years: 2, citation: "Tex. Civ. Prac. & Rem. Code § 16.003"}`
- **THEN** `state_filing_period` has a row for `/tx/` with `years` 2

### Requirement: Filing periods come from the manual source

Rows of `state_filing_period` SHALL come only from the manual source's record kind `StateFilingPeriod` (artifact kind `StateFilingPeriods`), shape `{location_path_id, years, citation}`, holding a state path such as `/tx/` that SHALL resolve to exactly one `location_path` of level `state`, or the import SHALL fail. `reset.ts` SHALL load `StateFilingPeriod` and `LicensingAuthority` with `LocationPaths` and `LocationPathAliases`, before any source that calls `data.agencies`.

#### Scenario: Non-state path

- **WHEN** a `StateFilingPeriod` record's `location_path_id` is an unknown path or a path whose level is not `state`
- **THEN** the import fails, naming the record

#### Scenario: Reset order

- **WHEN** `data reset` runs
- **THEN** `StateFilingPeriod` is loaded before any source that calls `data.agencies`

### Requirement: One agency rule selects agencies

`public.selected_agency(as_of date) returns setof public.agency` SHALL return agencies with an `agency_personnel` row of status `Current`, and agencies with a `Former` row whose `employment_end` is on or after `as_of - make_interval(years => years)` for the agency's state, the `location_path` ancestor of level `state`. An `Unknown` row, or a `Former` row with an unknown end, SHALL NOT select. `parent_federal_agency_id` SHALL NOT select. `site_agency_page_selection` SHALL be dropped.

#### Scenario: End on the cutoff

- **WHEN** a Texas agency's only row ended 2024-12-03 and as-of is 2026-12-03
- **THEN** the agency is selected; with an end of 2024-12-02 it is not

#### Scenario: Leap day

- **WHEN** as-of is 2028-02-29 and the period is 2 years
- **THEN** the cutoff is 2026-02-28

#### Scenario: Minnesota uses six years

- **WHEN** a Minnesota agency's only row ended 2021-01-01 and as-of is 2026-12-03
- **THEN** the agency is selected

#### Scenario: Agency with a federal parent and no rows

- **WHEN** an agency has `parent_federal_agency_id` set and no `agency_personnel` row
- **THEN** it is not selected

### Requirement: Selection raises on a missing filing period

For an agency that has no `Current` row and has a `Former` row with a known end, `selected_agency` SHALL raise naming the agency when the agency has no state, and naming the state when the state has no `state_filing_period` row.

#### Scenario: Missing filing period

- **WHEN** an agency needs a filing period and its state has no `state_filing_period` row
- **THEN** `selected_agency` raises naming the state

#### Scenario: Agency with no state

- **WHEN** an agency needs a filing period and its location has no ancestor of level `state`
- **THEN** `selected_agency` raises naming the agency

### Requirement: Aged-out agencies are listed

`public.aged_out_agency(as_of date) returns setof public.agency` SHALL return the agencies `selected_agency(as_of)` does not return that have a `Former` row with a known `employment_end`.

#### Scenario: End one day before the cutoff

- **WHEN** a Texas agency's only row ended 2024-12-02 and as-of is 2026-12-03
- **THEN** the agency is in `aged_out_agency`

#### Scenario: Unknown end

- **WHEN** an agency's only rows are `Former` with an unknown end
- **THEN** it is in neither `selected_agency` nor `aged_out_agency`

### Requirement: Every table has a graph role

Schema `meta` SHALL hold `meta.catalog(schema_name, table_name, column_name default '', properties jsonb, primary key (schema_name, table_name, column_name))`, not exposed through PostgREST. Every table (`pg_class` with `relkind in ('r','p')` in `public`, not owned by an extension) SHALL have exactly one table-level row whose `properties ->> 'graph'` is `root`, `record`, `reference` or `operational`, starting with the roles in design §"Table roles".

#### Scenario: Roots

- **WHEN** the migration has run
- **THEN** `agency` and `federal_agency` have role `root`

### Requirement: The graph check names the table at fault

`meta.check_graph()` SHALL raise, naming the table, when a role is missing or invalid or names a missing table, when a `record` or `reference` table has no distance, or when a node table lacks a one-column primary key.

#### Scenario: Table with no role

- **WHEN** a migration adds a table with no `meta.catalog` row
- **THEN** `meta.check_graph()` raises naming the table

#### Scenario: Unreachable record table

- **WHEN** a `record` table's only foreign key is to `location_path`
- **THEN** it has no distance and `meta.check_graph()` raises naming it

#### Scenario: Composite primary key

- **WHEN** a node table has a two-column primary key
- **THEN** `meta.check_graph()` raises naming it

### Requirement: Edge direction follows distance to the roots

`root` tables SHALL be at distance 0, and a table's distance SHALL be the fewest foreign-key hops from a root, with no hop leaving a `reference` table except its self-reference. A key SHALL be an edge from the smaller distance to the larger; a key between equal distances SHALL NOT be an edge. No edge SHALL leave a `reference` table except its self-reference, child to parent; a `record` self-reference SHALL NOT be an edge.

#### Scenario: Today's graph

- **WHEN** the graph is derived from this branch's migrations
- **THEN** its edges and distances equal design §"The graph today"

### Requirement: The approved graph is stored in the database

`meta.approved_edge(constraint_name, from_table, to_table, key_table, key_columns, referenced_columns, distance, primary key (constraint_name, key_table))` SHALL hold the approved edges, with schema-qualified table names. Only a migration SHALL change it. The walk SHALL follow only its rows.

#### Scenario: New foreign key not approved

- **WHEN** a migration adds a foreign key and no migration approves it
- **THEN** the walk does not follow the key

### Requirement: graph approve writes the approving migration

`npm run cli -- graph approve` SHALL build a throwaway database from the branch's migrations in the container `test/cli/database/intake-postgres.ts` uses, run `meta.check_graph()`, derive the graph, write a migration that inserts and deletes only the differing `meta.approved_edge` rows, and print the foreign keys that are not edges. It SHALL never read the shared database. CI SHALL fail when it would write a migration on the merged head.

#### Scenario: Approving twice

- **WHEN** `graph approve` runs twice with no schema change between
- **THEN** the second run writes no migration

#### Scenario: CI on an unapproved key

- **WHEN** a pull request adds a foreign key without the approving migration
- **THEN** CI fails

### Requirement: The walk records reached rows

The refresh SHALL fill `reached_record(table_name, row_id, published, primary key (table_name, row_id))` from every `federal_agency` and `selected_agency(as_of)` row with `published` true, then from every `aged_out_agency(as_of)` row with `published` false, inserting only absent rows.

#### Scenario: Reached by both passes

- **WHEN** a person has rows at a selected agency and at an aged-out agency
- **THEN** the person's `reached_record` row has `published` true

#### Scenario: Shared case does not spread

- **WHEN** a civil case links an `agency_personnel` row at a selected agency and one at an unselected agency
- **THEN** the case is reached, and the unselected agency is not

#### Scenario: Location chain

- **WHEN** an agency at a place is reached
- **THEN** the place, its area and its state are in `reached_record`

#### Scenario: Composite key

- **WHEN** an agency is reached
- **THEN** its `location_path` is reached through `agency_location_path_place_fkey` as well as `agency_location_path_id_fkey`

#### Scenario: Arrest profile of a reached agency

- **WHEN** an agency is reached and an `agency_arrest_profile` row references it
- **THEN** that profile is in `reached_record` with the agency's `published` value

### Requirement: The walk follows approved edges in distance order

For each `meta.approved_edge` row between different tables, in order of `distance`, the walk SHALL insert the `to_table` rows the key links to rows already in `reached_record`, in either key direction; a key with a null column SHALL reach nothing. It SHALL then follow each `reference` self-reference to the row with no parent.

#### Scenario: Null key

- **WHEN** a reached `agency_personnel` row has a null `license_id`
- **THEN** it reaches no `license` row

### Requirement: The refresh takes an as-of date

`public.refresh_site_projections(as_of date) returns timestamptz` SHALL replace `refresh_site_projections()` and, in one transaction, record the refresh in `site_refresh`, run `meta.check_graph()`, fill and analyze `reached_record`, refresh each materialized view after the views it reads (`site_annotation` last), run `assert_site_projections()`, and return `refreshed_at`. A failed step SHALL leave the previous projections.

#### Scenario: Refresh order

- **WHEN** the refresh runs
- **THEN** its view order agrees with `pg_depend`/`pg_rewrite`

#### Scenario: Failed refresh

- **WHEN** `assert_site_projections()` raises
- **THEN** `site_refresh` and every materialized view keep their previous contents

### Requirement: site_refresh holds the last refresh

`public.site_refresh(refreshed_at timestamptz not null, as_of date not null)` SHALL hold at most one row. Each refresh SHALL replace it with `(clock_timestamp(), as_of)`.

#### Scenario: Second refresh

- **WHEN** a refresh at as-of `2026-12-03` is followed by one at `2027-01-01`
- **THEN** `site_refresh` holds one row, with as-of `2027-01-01` and a later `refreshed_at`

### Requirement: Count views are materialized

`site_agency_count`, `site_personnel_count`, `site_federal_agency_count`, `site_personnel_state_count` and `site_location_count` SHALL be materialized views refreshed by `refresh_site_projections(as_of)`.

#### Scenario: Count and list from one refresh

- **WHEN** the refresh completes
- **THEN** each of the five count views is a materialized view

### Requirement: Refresh assertions cover reached rows

`assert_site_projections()` SHALL keep PR #99's assertions, except that a review SHALL need an `incident_date` only when it is in `reached_record`. It SHALL also raise, naming the agency, for an `agency` in `reached_record` whose `location_path` is not a place under an `administrative_area` under a `state`.

#### Scenario: Unreached review with no date

- **WHEN** a review outside `reached_record` has no `incident_date`
- **THEN** the refresh succeeds; when the review is in `reached_record`, the refresh raises

#### Scenario: Broken chain

- **WHEN** an agency in `reached_record` sits at a place with no area parent
- **THEN** `assert_site_projections()` raises naming the agency

### Requirement: page_path lists every page URL with a status

The materialized view `page_path` SHALL replace `site_page`, with columns `path`, `page_type`, `entity_kind`, `entity_id`, `state_path`, `state_code`, `lastmod` and `status` (`published` or `aged_out`), and a unique index on `path`. It SHALL have one row per page-table row in `reached_record`, `published` when `published` is true and `aged_out` otherwise. The page views SHALL take `path`, `state_path`, `state_code` and `lastmod` from it.

#### Scenario: Aged-out agency page

- **WHEN** an agency is in `aged_out_agency(as_of)`
- **THEN** its `page_path` row has `status` `aged_out`

#### Scenario: Duplicate path

- **WHEN** two `page_path` rows have the same `path`, one of them `aged_out`
- **THEN** the refresh raises naming the path

### Requirement: List routes have page_path rows

`page_path` SHALL have one row per list route of design §"Routes" whose owner has a `page_path` row and whose list has rows, reading "reached" as in `reached_record`. Its `status` SHALL be `published` only when the owner is `published` and the list as a published page shows it has a row.

#### Scenario: List that a published page shows empty

- **WHEN** case X links published agency A elsewhere and aged-out agency B at place Q, and Q is published only through agency C, which has no cases
- **THEN** `Q/civil-cases/` has `status` `aged_out`

### Requirement: Federal agency topic routes have page_path rows

`page_path` SHALL have a `topic` row, with the federal agency row's `entity_kind`, `entity_id`, `state_path`, `state_code` and `lastmod`, for each `/federal/{slug}/` route `personnel/`, `reports/` and `civil-cases/` whose list has a row: reached `personnel`, `reviews` or `civil_cases` linked through `agency_personnel` to the agency's offices. Its `status` SHALL be `published` when the federal agency is `published` and a listed row is reached with `published` true.

#### Scenario: Federal agency with personnel only

- **WHEN** a federal agency's offices have personnel and no linked review or civil case
- **THEN** it has a `published` `personnel/` row and no `reports/` or `civil-cases/` row

### Requirement: The federal agency personnel total counts each person once

`site_federal_agency_count` and `site_federal_agency_page` SHALL have `personnel_count`, the distinct `personnel` with an `agency_personnel` row at any office of the federal agency, as `site_agency_count.personnel_count` counts them for one agency. `site_topic_page` SHALL hold the `published` federal agency topic rows with `scope_kind` `federal_agency` and that page's count for the topic.

#### Scenario: Person at two offices

- **WHEN** a person has `agency_personnel` rows at two offices of one federal agency
- **THEN** `personnel_count` counts the person once

### Requirement: The personnel listing and state counts hold current people at reached agencies

`site_personnel_listing` SHALL list each person in `reached_record` with `published` true who has a `Current` `agency_personnel` row at an agency in `reached_record` with `published` true. `site_personnel_state_count` SHALL count such a person in each state where one of those `Current` rows' agency is located, so a person with `Current` rows in two states counts in both.

#### Scenario: Person only at an aged-out agency

- **WHEN** a person's only rows are at an aged-out agency
- **THEN** the person is absent from `site_personnel_listing` and from every `site_personnel_state_count` row

#### Scenario: Current rows in two states

- **WHEN** a person has `Current` rows at selected agencies in `/tx/` and `/mn/`
- **THEN** `site_personnel_state_count` counts the person once in each state

### Requirement: Location counts and lists hold reached rows

`site_location_count`, `site_report_archive_report` (and `site_report_archive_page.report_count`), and the location and federal scopes of `site_civil_case_scope` (and `site_federal_agency_page.report_count` and `.civil_case_count`) SHALL count and list only reached `reviews` and `civil_cases`. `site_licensing_authority_page` and `site_licensing_authority_count` SHALL hold only authorities with a `page_path` row.

#### Scenario: Unreached review at a published place

- **WHEN** a review at a published place is not reached
- **THEN** the place's report archive neither lists nor counts it

### Requirement: Annotations link only to published pages

`site_annotation` SHALL expose the attachment's `(entity_kind, entity_id)` in place of `page_path` and `page_type`, and SHALL return a stored link's url only when its url before any `#` equals the `path` of a `published` `page_path` row, and null otherwise.

#### Scenario: Link to a page/N/ URL

- **WHEN** an annotation's stored link points at a `page/2/` URL
- **THEN** `site_annotation` returns a null url for it

### Requirement: Acquire searches selected agencies

`data.agencies({ selectedOn })` SHALL return only agencies in `selected_agency(selectedOn)`, keeping the order and cursor `officer_count desc, id desc`. Callers (CourtListener, Clearinghouse, YouTube) SHALL pass the run's UTC date. `minOfficers` SHALL NOT exist.

#### Scenario: Aged-out agency is not searched

- **WHEN** an agency is in `aged_out_agency` for the run's date
- **THEN** `data.agencies` does not return it
