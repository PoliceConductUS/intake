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

Entry 000027 changes nothing else. Entry 000026 also spells out CSCD; see `expand-agency-abbreviations/verify.md`.
