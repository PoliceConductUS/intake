# Verification

Run on 2026-12-19 against the local database, with commit 80177a1.

## Tests

`test/cli/data/agency-alternate-names.integration.test.ts` runs the data CLI against a throwaway database: the original spelling is recorded, stays when the source changes its spelling, matches its agency, and matches neither of two agencies that share it.

## Data

The migration was applied with `supabase migration up` and the data with `data up`.

| Source                                         | Entry  | Original spellings added | Agencies |
| ---------------------------------------------- | ------ | ------------------------ | -------- |
| `gov/texas/tcole`                              | 000026 | 2,409                    | 2,409    |
| `com/site/my/mnitservices/post-license-search` | 000027 | 381                      | 381      |
| `net/bpl-orsnapshot/www/public-inquiry-cj`     | 000028 | 2                        | 2        |

Entry 000028 also holds everything Oregon changed since the last full acquire.

Entry 000027 changes nothing else. Entry 000026 also spells out CSCD; see `expand-agency-abbreviations/verify.md`.

## 4.1: every agency source (2026-12-23)

Read-only, on the shared database at `127.0.0.1:54322`. Agencies come from three sources, and each has its original spellings in `agency_alternate_name`:

| Source                                         | Agencies | Original spellings | Agencies with one |
| ---------------------------------------------- | -------- | ------------------ | ----------------- |
| `gov/texas/tcole`                              | 3,670    | 2,409              | 2,409             |
| `com/site/my/mnitservices/post-license-search` | 394      | 381                | 381               |
| `net/bpl-orsnapshot/www/public-inquiry-cj`     | 254      | 2                  | 2                 |

The table holds 2,792 rows. The record of 2026-12-19 above does not list the Oregon rows.

## 5.1: validation (2026-12-23)

`mise exec -- npm run validate` on `owner-list-fixes` on 2026-12-23, on the tree of the commit that records this: exit 0; 261 test files and 3,777 tests passed, none failed or skipped; OpenSpec 77 passed. `npx openspec validate agency-alternate-names --strict`: valid.
