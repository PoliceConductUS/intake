## Context

The approved design is the website repository's
`openspec/changes/publish-from-selected-agencies/brainstorm.md` (commit
`97f2195`). Its exact rules (tables, columns, functions, the walk, the
routes) are not copied here; this file names the [intake] decisions and
where each rule lives. "Design §X" means section X of that file.

Today intake selects at import (`selectAgencyGraph`, `InitialAgencyRoots`,
`personnelSourceNames`), and PR #99 (`supply-site-display-data`, this
branch) adds `site_*` views with their own selection,
`site_agency_page_selection`. Both are replaced.

## Goals / Non-Goals

**Goals:**

- Import every valid record (design §"Intake changes").
- One definition of employment status and one agency rule, evaluated per
  refresh for an as-of date (design §"Employment status", §"The agency
  rule").
- Publish rows by reach along an approved foreign-key graph stored in the
  database (design §"The graph").
- One list of page URLs with `published` or `aged_out` status, `page_path`
  (design §"What is published").

**Non-Goals:**

- The website's loaders, redirect check and first deploy: website change of
  the same name.
- Keeping any history of selection.
- PR #99's remaining tasks not named in design §"Specs changed".

## Decisions

- **Selection at refresh, in intake.** Import is permanent and the selected
  set changes daily; the website cannot hold the rule because acquire needs
  it too (design §"Approaches").
- **Edge direction from distance to the roots**, with table roles in
  `meta.catalog` and the approved graph in `meta.approved_edge`, changed only
  by a migration that `npm run cli -- graph approve` writes. The refresh does
  not compare graphs; CI runs `graph approve` on the merged head and fails
  when it would write a migration (design §"The approved graph").
- **`reported_employment`** records what a source states directly; a known
  end date wins over it (design §"Employment status").
- **Two walk passes** fill `reached_record`: selected agencies and federal
  agencies with `published` true, then aged-out agencies with `published`
  false for rows not already present (design §"The walk").
- **`page_path`** replaces `site_page`; the page views take their paths,
  `state_path`, `state_code` and `lastmod` from it (design §"`page_path`").
  The `counties/`, `places/` and `agencies/` list rows take the owner
  location's `lastmod`; `aged_out` rows keep their computed `lastmod` (owner
  decision, 2026-12-05; the table in `supply-site-display-data/design.md`).
- **Count views become materialized** so a count and its list come from one
  refresh (design §"The refresh", step 4).
- **MN POST roster agency_personnel rows** are keyed `${agency.id}|${licenseId}`; history
  rows keep their keys; the one `coverage_link_agency_personnel` row from
  `org/psvproject/arrest-tracker` points at the new key (design §"Import and
  sources").
- **Migration placement.** PR #99's own migrations are edited in place. New
  objects PR #99's views read (`meta`, `state_filing_period`,
  `reported_employment`, `employment_status`, `employment_end`,
  `site_refresh`, `reached_record`) go in a migration dated before
  `20261122000000`; drops of objects already on intake `main`
  (`build_page_payload`, `agency_zip_index`, `location_path_closure`) go in a
  migration dated after `20261123300000`.
- **`import-arrest-records` gives each table it adds a `meta.catalog` role**
  in its own migration.

## Risks / Trade-offs

- [A branch adds a foreign key to the shared database without approving
  it] → the walk ignores the unapproved edge until a migration approves it;
  CI catches it on the pull request.
- [An agency whose only rows are `Former` with an unknown end stops being
  selected] → it is neither selected nor aged out; the website's redirect
  check fails its removed URLs and they get `route-absences.json` entries by
  hand (owner decision, 2026-12-04).
- [MN POST leavers stay `Current`] → accepted limit (owner decision,
  2026-12-04).
- [Re-keying MN roster agency_personnel rows changes their canonical IDs] → the rollout
  `data reset` leaves only the new keys; records that point at them are
  repointed.

## Migration Plan

1. Merge this branch (PR #99) before the website branch `ddl-openspec`; the
   old website fails to build against the new schema.
2. Enter the four `StateFilingPeriod` records through the manual source's
   acquire, then `npm run cli -- data reset --no-acquire`, after confirming no
   other worktree is mid-verification on `127.0.0.1:54322`.
3. Rollback: the product owner restores database state as needed.
