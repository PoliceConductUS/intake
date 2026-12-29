# ADR 0050: The Site Reads Database Views

## Status

Proposed (2026-12-23). The owner decided on 2026-11-22 that the website is a
generated view of the database, and approved the change
`supply-site-display-data` the same day. This ADR records that decision for
intake. The open questions of that change's `design.md` are not decided here.

## Context

policeconduct.org is built from the database intake loads. Until website
commit `84c5cec` the website decided content itself: which agencies, people,
reports and civil cases get a page, how records connect, what a status or
label says, and every public count. Its script
`scripts/refresh-build-projections.mjs` also wrote three tables,
`build_page_payload`, `location_path_closure` and `agency_zip_index`.

Two copies of a rule drift. A count worked out in a website loader and the
same count worked out in SQL gave different numbers, and a rule in website
code could not be tested against a database built from intake's migrations.

Intake's own rules already say where data comes from: every row reaches the
database through envelopes and recorded mutations (ADR 0033), and `data up`
never calculates.

## Decision

The website reads tables and views and decides nothing about content. Intake
and the database supply everything a page shows.

- **Fact columns.** A fact the site shows is a stored column or row that
  intake fills from a source or a manual record. The site shows it as stored.
- **Selection views.** Which pages exist is `public.page_path`: one row per
  page, with its `page_type`, the record it belongs to (`entity_kind`,
  `entity_id`), `lastmod` and `status` (`published` or `aged_out`). The site
  builds a page only for a `published` row. What a page lists comes from a
  `public.site_*` view shaped to that page, read by path.
- **Count views.** Every public count is one SQL definition in an intake
  migration: a column of a `site_*` page view or of a `site_*_count` view.
  Counts are distinct and come from recorded rows.
- **Projections in the database.** `page_path` and the `site_*` views are
  views and materialized views defined in `supabase/migrations/`. The website
  writes none of them. `build_page_payload`, `location_path_closure` and
  `agency_zip_index` are dropped.
- **Refresh function.** `public.refresh_site_projections(as_of)` refreshes
  every materialized view in dependency order, with one "today" for the whole
  build, and then runs `public.assert_site_projections()`, which raises when
  the data cannot give a page its path. `data up` does not call it.

A view name starts with `site_`, apart from `page_path`, so the website's
read surface is easy to find. Each materialized view has a unique index on
its own key, so two rows for one page fail the refresh.

Sorting, count phrases, pagination, map padding and other formatting stay on
the website: they change how a value looks and not what it is.

## Consequences

- A page rule or a count is changed in a migration and tested against a
  database built from every migration
  (`test/cli/database/site-page-views.integration.test.ts`,
  `page-path.integration.test.ts`).
- A materialized view's query cannot change in place. A migration that
  changes one drops and creates again every view that reads it.
- The views are created `with no data`. After such a migration reaches a
  database, the refresh must run before a website build.
- The views are a snapshot taken at the refresh. A table the website also
  reads directly can change after it, so the data must not change between the
  refresh and the build.
- When a page needs a value the database does not hold, intake adds it. The
  website does not work it out.
- The website depends on the names and columns of `page_path` and the
  `site_*` views. Changing one is a change for both repositories.

## Open

The open questions of `openspec/changes/supply-site-display-data/design.md`
stay with the owner, among them the public status words (question 1), the
location personnel count (question 6), who calls the refresh (question 9) and
how production is rebuilt (question 12).
