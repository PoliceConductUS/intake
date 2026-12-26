## Why

The policeconduct.org change `personnel-training-pages` moves a person's courses to their own paged page, `/personnel/{slug}/training/`, 50 courses a page. The site builds a person topic route only when `public.page_path` has a `topic` row for it with `status` `published`, and it counts the later pages from `public.site_topic_page.record_count`. Intake publishes no `training` topic today, so the site build fails for every published person who has `public.personnel_education` rows: the profile throws "has courses but no published training page".

With the data of 2026-12-20: 10,840 people have 1,803,731 courses; 10,767 of them have a published personnel page (the other 73 are outside `reached_record` and get no route), and 9,369 of those have more than 50 courses.

## What Changes

- `page_path` gains a `topic` row at `/personnel/{slug}/training/` for each person in `reached_record` (the rows the refresh walk reached) who has at least one `personnel_education` row. Its `status` is the person's.
- `site_topic_page` gains the `training` topic. Its `record_count` is the person's number of `personnel_education` rows.
- The `training/` row's `lastmod` is the latest of the person's `lastmod` and the newest `updated_at` or `created_at` of their `personnel_education` rows. The person page's own `lastmod` is unchanged.
- A person with no courses, or outside `reached_record`, has no `training/` row.
- `personnel_education` gains an index on `personnel_id`.

## Capabilities

### Modified Capabilities

- `publish-from-selected-agencies`: the personnel list routes (`reports/` and `civil-cases/`) gain `training/`, and `site_topic_page` counts courses.

## Impact

- One new migration in `supabase/migrations/` that adds the index and drops and creates again `page_path` and every materialized view that reads it, directly or through another dropped view. `refresh_site_projections(as_of)` is unchanged.
- Tests: `test/cli/database/page-path.integration.test.ts` gains the training cases; `test/cli/database/site-page-views.integration.test.ts` runs unchanged as a regression check (no `personnel_education` fixture rows).
- No new generated types: no table or column changes. The generated migration list and fingerprint (`src/shared/io/entity-specs.ts`) and the format version in `docs/data-request-format.md` take the new migration, as for every migration.
- policeconduct.org: `personnel-training-pages` needs this migration in the database before its build passes.
