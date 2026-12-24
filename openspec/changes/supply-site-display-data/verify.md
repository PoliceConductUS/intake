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
