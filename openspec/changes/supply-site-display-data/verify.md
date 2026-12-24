# Verification

## Task 9.11: what a message may hold (2026-12-23)

The owner ruled on 2026-12-23 that a task that disagrees with the implementation is corrected to match it. The task's pass said "no message holds an ID, slug or URL". The requirement "Public messages hold no internal identifiers" of this change's spec `annotation-message-codes` names a canonical ID, a slug, a source namespace and a field name, not a URL. `move-complaint-summaries-to-generate`, requirement "Intake writes the annotation's reader-facing text", requires each complaint message to end with the case's CourtListener address. The task's pass and the design's table row now say "no ID or slug" and allow the public address of the source record.

Read-only, on the shared database at `127.0.0.1:54322`:

| Check                                                                                     | Result                                                               |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `data_annotation` rows; rows whose message holds a URL                                    | 2,549; 1,448                                                         |
| Active rows; active rows whose message holds a URL                                        | 2,539; 1,448                                                         |
| Messages with a URL that is not on `www.courtlistener.com`                                | 0                                                                    |
| Source of the messages with a URL                                                         | all 1,448 from `com/courtlistener/www/api`                           |
| Active messages that hold a cuid2-shaped ID, or the slug of the attached person or agency | 0                                                                    |
| Active rows without exactly one attachment column                                         | 0                                                                    |
| `site_annotation` rows; distinct annotations in it                                        | 2,539; 2,539                                                         |
| `site_annotation` rows with no `type_label`                                               | 0                                                                    |
| `data_annotation_type` rows                                                               | `warning` "Warning", `error` "Data error", `correction` "Correction" |

## Tasks 9.2a, 9.11a and 9.16: where they stand (2026-12-23)

Read-only, same database. No migration was written.

- 9.2a: no `location_path` row has a null `segment`, and `state_code` is set on state rows only (0 rows break either rule). The migration is not written.
- 9.11a: the three `data_annotation_type` rows exist and no `data_annotation` row has null `links` (0 of 2,549). The migration is not written.
- 9.16: `public.site_personnel_headline_assignment` still exists. No file under `src/` of policeconduct.org `personnel-section-order` at `0ae8d670` names it. The drop migration is not written.

## Tasks 9.2a, 9.11a and 9.16, and `site_annotation.record_url` (2026-12-23, later the same day)

The owner ruled "Write and apply" for tasks 9.2a, 9.11a and 9.16, and "Code moves to intake" for the annotation link rule of policeconduct.org `fix-licensing-authority-annotations` task 3.3.

Before applying: `pg_stat_activity` showed no session that was not idle, and no intake, `supabase db` or website build process was running. `supabase migration list` showed exactly three pending migrations. `supabase migration up` applied them; no reset was run. `npm run refresh:build-projections` in policeconduct.org then filled `site_annotation` (59 s).

| Migration                                                      | What it does                                                                                                                                 |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261223000000_location_path_required_segment_state_code.sql` | Task 9.2a: `location_path.segment` NOT NULL; check `location_path_state_code_on_state_rows` `((level = 'state') = (state_code is not null))` |
| `20261223010000_data_annotation_required_links_attachment.sql` | Task 9.11a, in part: `data_annotation.links` NOT NULL; `data_annotation_one_attachment` requires exactly one attachment column               |
| `20261223020000_site_annotation_record_url.sql`                | `site_annotation` gains `record_url`; its other columns, rows and indexes are unchanged                                                      |

Read-only, on the shared database at `127.0.0.1:54322`, after the migrations and the refresh:

| Check                                                                                                          | Result                                                                                                                |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Latest applied migration                                                                                       | `20261223020000`                                                                                                      |
| `location_path` rows; rows that broke either rule before the migration                                         | 60,399; 0                                                                                                             |
| `data_annotation` rows; rows with null `links` or without exactly one attachment before the migration          | 2,549; 0                                                                                                              |
| `DataAnnotationCreate` mutations in the workspace chain; those without links or without exactly one attachment | 2,549; 0                                                                                                              |
| `site_annotation` rows                                                                                         | 2,539                                                                                                                 |
| Rows whose `record_url` differs from the rule the website applied until now                                    | 0                                                                                                                     |
| `record_url` set, by `entity_kind`                                                                             | Agency 103 of 143; CivilCase 1,450 of 1,450; LicensingAuthority 645 of 645; LocationPath 0 of 4; Personnel 294 of 297 |
| LicensingAuthority `record_url` values                                                                         | `/mn/…` 62, `/or/…` 268, `/tx/licensing-authority/data-annotations/` 315                                              |

**9.11a, the `data_annotation.type` foreign key: not written.** The chain that today's `data reset` wrote has four `DataAnnotationCreate` mutations in its first entry (`000001`, `gov/census/www2/gazetteer`), and annotations in entries `000005` to `000015`. The three `DataAnnotationTypeCreate` mutations are in entry `000019`, the manual source's second entry. With the foreign key, the next `data reset`, or any replay of this chain on an empty database, fails at entry `000001`. Writing the key needs a decision on how the type rows come to exist before the first annotation.

**9.16: not written.** `site_personnel_headline_assignment` is in use. `pg_depend` lists `page_path` as depending on it: the `personnel_page` part of `page_path` joins it to give a personnel page the `state_path` and `state_code` of the headline agency. In policeconduct.org `personnel-section-order`, `tests/e2e/employment-status.spec.ts` queries it twice and `scripts/validate-schema-contract.mjs` requires it. No file under that repository's `src/` names it.

**Generated files.** `src/shared/io/entity-specs.ts` and `docs/data-request-format.md` are regenerated from a database built from every migration: the migration list and schema checksum, `links` as a required column of `DataAnnotation`, and format version `20261223020000`.

**Test fixtures.** 23 test files inserted `location_path` rows, or sent `LocationPath` records, without a `segment` or without a `state_code` on a state row. Each now supplies them; no assertion changed. The test "an active annotation without links or an attachment fails the refresh" is removed: the table now refuses that write, which the new constraint test covers. `assert_site_projections()` still holds its checks for these rules; they can no longer fire.

**Other intake worktrees.** `src/shared/io/entity-specs.ts` lists the migrations the envelope specs were generated against, and an import stops when the database holds a different list. A worktree without these three migrations stops with "Database schema is out of sync with the generated envelope specs" until it has this branch.

## `npm run validate` on `21a2639` (2026-12-23)

`mise exec -- npm run validate` on the pushed head `21a2639`, Node v26.15.1: exit 0. `format:check` passed; `lint` (shell syntax and typecheck) passed; `test:vitest` 261 test files and 3,779 tests passed, 0 failed, 0 skipped; `build` passed; `openspec:validate` 77 passed, 0 failed, no warnings. The same command passed in the pre-commit hook of `297e7b4` and `21a2639`.
