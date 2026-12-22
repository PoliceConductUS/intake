## Context

`public.page_path` is a materialized view, last created in `20261209000000_federal_topic_page_path.sql`. Its paths are built in the view from stored slugs (`'/personnel/' || p.slug || '/'`) and are not stored in a table. Its `personnel_topic` part adds `reports/` and `civil-cases/` for each person in `reached_record` (the rows the refresh walk reached) whose list has a row. These are all-related lists: the owner must be reached, but any related row counts, reached or not, published or not. A topic row copies the person row's `entity_kind`, `entity_id`, `state_path`, `state_code`, `lastmod` and `published`; the view turns `published` into its `status` column, `published` or `aged_out`.

A course is one `personnel_education` row.

`public.site_topic_page`, last created in `20261214000000_license_action_details.sql`, reads the `topic` rows of `page_path` with `status` `published`. `scope_path` is the path of the page the topic belongs to, and `scope_kind` its kind (`personnel` for a person). It matches each topic to its scope by `topic_page.path = scope.path || topic.topic || '/'` over the values `personnel`, `reports`, `civil-cases`, and takes `record_count` from the scope page's view (`site_personnel_page.report_count` or `civil_case_count` for a person). Those source columns are integer; `site_topic_page` casts nothing, and the new `course` CTE casts its `count(*)` to integer (decision 5).

The site reads every `personnel_education` row of a person, with no `reached_record` filter (`src/lib/data/personnel-education.ts` in policeconduct.org). The column is `personnel_id text not null references public.personnel (id) on delete restrict`. The table has only its primary key index on `id`.

## Decisions

1. **Topic name `training`.** The route is `/personnel/{slug}/training/`, the value the site's `PersonnelTopicKind` already accepts.
2. **A new migration that redefines the views.** A materialized view's query cannot change in place. The migration drops, by name, in one statement and without cascade, `page_path` and every materialized view that reads it, directly or through another listed view, and creates them again: `page_path` and `site_topic_page` with the changes below, the others unchanged from their latest definitions. An unnamed dependent fails the drop. They are created again in the reverse of the drop order, `page_path` first, with all their indexes. `refresh_site_projections(as_of)` refreshes them by name and is unchanged. `site_federal_agency_count` reads none of the dropped views and stays; `site_federal_agency_page` reads it, which is fine.

   | Drop order                       | Created again as in                  |
   | -------------------------------- | ------------------------------------ |
   | `site_annotation`                | 20261214000000                       |
   | `site_topic_page`                | 20261214000000, changed (decision 5) |
   | `site_licensing_authority_count` | 20261214000000                       |
   | `site_licensing_authority_page`  | 20261214000000                       |
   | `site_civil_case_scope`          | 20261214000000                       |
   | `site_federal_agency_page`       | 20261214000000                       |
   | `site_federal_branch`            | 20261214000000                       |
   | `site_civil_case_personnel`      | 20261214000000                       |
   | `site_civil_case_page`           | 20261209000000                       |
   | `site_report_archive_page`       | 20261209000000                       |
   | `site_report_archive_report`     | 20261209000000                       |
   | `site_report_personnel`          | 20261214000000                       |
   | `site_report_page`               | 20261209000000                       |
   | `site_personnel_listing`         | 20261214000000                       |
   | `site_assignment`                | 20261214000000                       |
   | `site_personnel_page`            | 20261214000000                       |
   | `site_state_map`                 | 20261214000000                       |
   | `site_location_page`             | 20261214000000                       |
   | `site_agency_phone`              | 20261214000000                       |
   | `site_agency_page`               | 20261214000000                       |
   | `page_path`                      | 20261209000000, changed (decision 3) |

3. **`page_path` row.** `personnel_topic`'s value tuples gain a third column, `lastmod` (decision 6), and it gains the value `('training', personnel_course.lastmod is not null, greatest(personnel_page.lastmod, personnel_course.lastmod))`; `reports` and `civil-cases` keep their `exists` and take `null::timestamp with time zone` as `lastmod`. `personnel_course` (decision 6) has a row for exactly the people with a course, so `lastmod is not null` is true exactly when the person has one. Like `reports/` and `civil-cases/`, it is an all-related list, and `status` is the person's. A published person whose reports and civil cases are unpublished still gets a `training/` row with `status` `published`: the row must exist for every published person with courses, or the profile build fails (`src/pages/personnel/[slug]/index.astro` in policeconduct.org throws "has courses but no published training page"). This is the training exception to "List routes have page_path rows" (spec, MODIFIED).
4. **No courses, no row.** A person with zero `personnel_education` rows, or a person outside `reached_record`, has no `training/` row in `page_path` and none in `site_topic_page`.
5. **`record_count` source.** `site_topic_page`'s value list gains `('training')`, and the inner `case topic.topic` of the `when 'Personnel'` branch of its `record_count` case gains `when 'training' then (select count(*)::integer from public.personnel_education as education where education.personnel_id = topic_page.entity_id)`, placed before that inner case's `else` (not the outer location `else`). `20261220000000` first joined a grouped `course` CTE instead; the planner estimated one topic row and reran that grouping of all 1.8 million courses for each of the 20,778 topic rows, so the refresh took over 12 minutes. `20261222000000_site_topic_page_course_count.sql` recreates only `site_topic_page` with the per-row count through `personnel_education_personnel_id_idx`: 0.41 s, the same 20,778 rows and training sum 1,801,442 (2026-12-22). A new migration, not an edit, so the shared database needs no reset (owner, 2026-12-22). `site_personnel_page` gains no column.
6. **`lastmod` source.** The owner decided on 2026-12-20 (the owner chose this over keeping the person's `lastmod`): the `training/` row's `lastmod` is the latest of the person row's `lastmod` and the `updated_at` and `created_at` of the person's `personnel_education` rows. This is for `training/` only: the person page's own `lastmod`, its `reports/` and `civil-cases/` rows and the profile's `ProfilePage.dateModified` (from `personnel.updated_at`) are unchanged. The person's `lastmod` does not take `personnel_education`; in the shared database on 2026-12-20, 14,952 course rows changed after their person's `lastmod`. Deleting a course does not advance `lastmod`, though it changes the content and the page count. In `page_path`, the CTE `personnel_course` takes each person's latest `greatest(updated_at, created_at)` over `personnel_education`; `personnel_topic` left joins it and its value list gains a third column, `lastmod`: `greatest(personnel_page.lastmod, personnel_course.lastmod)` for `training`, null for `reports` and `civil-cases`, which keep `personnel_page.lastmod` through `coalesce`.
7. **Index.** The migration adds `create index personnel_education_personnel_id_idx on public.personnel_education (personnel_id)`, for the site's per-person course reads (`src/lib/data/personnel-education.ts` in policeconduct.org) and the foreign-key check on `personnel_education.personnel_id` when a `personnel` row is deleted; the database review found both need it. The per-row count of decision 5 uses it; the grouped scan of decision 6 reads the whole table and does not.

## Risks

- Page growth: 10,767 training routes, all for published people (no aged-out person in the shared database has courses), and at 50 a page about 41,500 more pages. The owner accepted the growth in `personnel-training-pages` on 2026-12-19; check again if the counts differ at release.

- The migration repeats large view definitions. A wrong copy changes another page. The tests of `page-path.integration.test.ts` and `site-page-views.integration.test.ts` run over all of them, and a diff of each recreated view against its source migration, other than the two named changes, is part of verification.
- `record_count` is a snapshot taken at `refresh_site_projections`, while the site reads `personnel_education` live. If courses change between the refresh and the build, the site pages from a stale count: added courses link to pages that were never built, and deleted courses make a built page past the last one fail. Courses must not change between the refresh and the build (the site also caches the set of people with courses once per process, in `personnel-education.ts`), so tasks 4.3 and 4.4 run the build right after the refresh. Follow-up for the site change `personnel-training-pages`, not built here: its static paths already page from `record_count`, but `PersonnelTopicPage.astro` (line 38, training branch only; other topics are single-page) takes `lastPage`, the past-last-page throw and `Pagination` from the live `education.length`. Its metric card shows `recordCount` while the list and pages use the live count, so the two can disagree. In `PersonnelTopicPage`, take `lastPage` from `record_count`, or fail when it does not equal the live count.

## Follow-ups

- Not this change: the main spec requirement "List routes have page_path rows" says a list topic row is `published` only when the list as a published page shows a row, while `20261209000000` gives personnel `reports/` and `civil-cases/` rows the person's `status` whatever their lists hold. This change's MODIFIED exception names only `training/` for the same reason. Correct that spec wording in a separate change.
