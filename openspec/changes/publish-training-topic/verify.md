# Verification

## 4.3: the migration and the course counts (2026-12-23)

The owner ruled on 2026-12-23 that a task that disagrees with what is recorded is corrected. The task asked for the time `refresh_site_projections` took, against the last refresh before the migration. Nobody recorded either time when the refresh ran, so no time is recorded here.

Read-only, on the shared database at `127.0.0.1:54322`:

- `supabase_migrations.schema_migrations` lists `20261220000000` (`personnel_training_topic`) and `20261222000000` (`site_topic_page_course_count`).
- No materialized view in `public` is unpopulated.

| Count                                                                              | Value     |
| ---------------------------------------------------------------------------------- | --------- |
| Published personnel pages in `page_path`                                           | 162,396   |
| Published people with `personnel_education` rows                                   | 10,767    |
| Their `personnel_education` rows                                                   | 1,801,442 |
| `training` rows of people in `site_topic_page`                                     | 10,767    |
| Sum of their `record_count`                                                        | 1,801,442 |
| Published people with courses whose `training` row is missing or has another count | 0         |
| `training` rows for a person who is not a published person with courses            | 0         |
| Published `/personnel/{slug}/training/` rows in `page_path`                        | 10,767    |

`personnel_education` holds 1,803,731 rows for 10,840 people; the difference is the people who have no published page.

## 4.4: the site build (2026-12-23)

The task named a build right after the refresh, which no document records. The recorded build is the full build and deploy of 2026-12-23 from policeconduct.org `personnel-section-order` at `0ae8d6701daed67ac1a43b96d56d71417e37e498`: `npm run deploy -- preview`, exit 0, served at `https://pr-70.preview.policeconduct.org`. The exit code is as reported by the session that ran the deploy.

Checked here:

- `3a64b345` ("feat: move personnel courses to a paged Training page") is an ancestor of `0ae8d670`, and that head has `src/pages/personnel/[slug]/training/page/[...page].astro`.
- `https://pr-70.preview.policeconduct.org/personnel/alton-hegg-xxg29s/training/` answers 200 with the heading "Alton Hegg Training", and the page names commit `0ae8d6701daed67ac1a43b96d56d71417e37e498`. The database gives that person a `training` row with `record_count` 83.

## Open

5.1, archiving, waits for the merge.
