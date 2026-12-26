## Why

Import drops valid records today: `selectAgencyGraph` keeps only agencies with an open assignment or a linked case, so history such as a 2024 agency_personnel row at Bastrop County Emergency Communications never reaches the database. Four definitions of "current" disagree across intake, the website script, PR #99 and website tests. The product owner wants the site to show the agencies a resident can still act on: an agency with a `Current` assignment, or a `Former` one that ended within the state's Section 1983 filing period, plus every federal office. That set changes daily as the filing period rolls forward, so selection belongs in each refresh, not at import. Approved design: website repository, `openspec/changes/publish-from-selected-agencies/brainstorm.md`, commit `97f2195`.

## What Changes

**Import**

- From: import keeps only records reachable from qualifying agency roots (`selectAgencyGraph`, `InitialAgencyRoots`, `personnelSourceNames`).
- To: import keeps every valid record. Oregon keeps open-ended assignments and agencies with no assignment, MN POST keys roster agency_personnel rows by agency and license, and Clearinghouse keeps pre-2022 cases.
- Impact: **BREAKING**. A `data reset` is required.

**Employment status**

- New column `agency_personnel.reported_employment`, and the functions `employment_status(ap, as_of)` and `employment_end(ap)`. These are the only definition of `Current`, `Former` and `Unknown`. PR #99's planned `agency_personnel.employment_status` column is deleted.

**Selection and the graph**

- New table `state_filing_period`, filled from the manual source's new `StateFilingPeriod` kind.
- New functions `selected_agency(as_of)` and `aged_out_agency(as_of)`.
- New schema `meta`, with `meta.catalog` (each table's graph role), `meta.approved_edge` (the approved graph) and `meta.check_graph()`.
- New CLI command `graph approve`. CI fails when it would write a migration.

**Refresh and pages**

- `refresh_site_projections()` becomes `refresh_site_projections(as_of)`. It records `site_refresh`, walks the graph into `reached_record`, and refreshes every materialized view.
- `page_path` replaces PR #99's `site_page`, with `status` `published` or `aged_out`.
- `site_agency_page_selection`, `build_page_payload`, `agency_zip_index` and `location_path_closure` are dropped.

**Acquire**

- From: `data.agencies({ minOfficers })`.
- To: `data.agencies({ selectedOn })`, which returns `selected_agency(selectedOn)`.

**PR #99 corrections**

- `reviews.agency_id` is removed from PR #99.
- PR #99's `employment_status` column is removed.
- `site_federal_branch` lists every federal office.
- PR #99 builds `site_agency_staff_other_civil_case`.

## Capabilities

### New Capabilities

- `publish-from-selected-agencies`: employment status, filing periods, agency selection, table roles and the approved graph, the walk, the refresh, `page_path`, and acquire's agency list.

### Modified Capabilities

- `agency-record-selection`: selection at import is replaced by "intake imports every valid record". The validity, identity and evidence requirements stay.
- `oregon-dpsst`: an open-ended assignment is kept whatever the affiliation's `active`, which sets `reported_employment`. Agencies with no assignment are kept.
- `mn-post-discipline-coverage`: the selection-retention requirements and `personnelSourceNames` are removed.
- `assignment-identities`: MN POST roster agency_personnel rows are keyed `${agency.id}|${licenseId}`, and the discipline and coverage records that point at them point at the new key.

## Impact

- **Migrations:** new objects, PR #99's migrations edited in place, and drops after PR #99's last migration.
- **Code:** `src/cli/import/artifacts`, `src/cli/database`, `src/cli/data`, `src/cli/acquire`, `src/cli/transform`, the new `src/cli/graph`; sources Oregon DPSST, MN POST, Clearinghouse, CourtListener, YouTube, arrest-tracker and the manual source.
- **Generated contracts:** envelope types are regenerated.
- **Data:** a `data reset` is required. The four `StateFilingPeriod` records are entered through the manual source.
- **Downstream:** the website change `publish-from-selected-agencies` (branch `ddl-openspec`) reads `refresh_site_projections(as_of)`, `page_path` and `site_refresh`, and merges after this branch.
- **In-flight intake changes rewritten:**
  - `keep-state-under-one-root`, `publish-source-data-annotations` and `import-arrest-records` drop their `agency-record-selection` deltas. `import-arrest-records` also gives each table it adds a `meta.catalog` role.
  - `report-every-left-out-source-record`: the Clearinghouse year drop and the MN `rosterId` text are removed.
  - `add-youtube-policeactivity-source`: `minOfficers` is removed.
  - `unknown-officer-records`: its `reviews.agency_id` mention is removed.
  - `type-annotation-envelopes`: its `agency-record-selection` mention is removed.
  - `supply-site-display-data` (PR #99): rewritten as listed under "PR #99 corrections".
