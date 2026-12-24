# Verification

## No `complaint-entries-unusable` code (2026-12-23)

The owner ruled on 2026-12-23 that a design that disagrees with the implementation is corrected to match it. The spec had a scenario that gave `complaint-entries-unusable` to a complaint in an entry with no entry number. No case reaches that code. Read on `owner-list-fixes` at `7a7e010`:

- A complaint in an entry with no number is still used. `courtlistener-agency-search`, requirement "The latest complaint": "An entry with no number (a missing or null `entry_number`) SHALL come after every numbered one" (its design, decision 4: the owner accepted this reading on 2026-12-20). `src/shared/courtlistener-complaint.ts:latestComplaint` orders it that way. Tests: "an entry with no number comes after every numbered one and does not stop the pick" (`test/shared/courtlistener-complaint.test.ts`) and "a complaint entry with no number does not stop the summary" (`test/import/artifacts/complaint-summary-resolvers.test.ts`).
- Entries of a changed shape, a blank or non-digit entry number included, stop `data generate` (owner, 2026-12-22).
- A chosen complaint with no filing date stops the import (owner, 2026-12-22).
- Entries with no complaint are `complaint-not-found`.
- `src/cli/import/artifacts/facades/complaint-summary-resolvers.ts` has one entries code, `complaint-entries`, for an entries call that failed.

Changed: the spec loses the scenario "No filing in the entries is a usable complaint" and the scenario "Message for `complaint-entries-unusable`", and gains "A complaint in an entry with no number" under "The latest identified complaint is selected". The design's step 11 and its three notes on step 11 no longer name the code. The split task states what is built and is ticked.

## A licensing authority for every state (2026-12-23)

Read-only, on the shared database at `127.0.0.1:54322`:

- `licensing_authority` holds 51 rows; the `name` of 48 comes from `org/policeconduct/manual`, and one each from the Texas, Oregon and Minnesota sources.
- Agencies are in nine states: `ar`, `dc`, `il`, `mn`, `or`, `pa`, `tx`, `va` and `wa`. Each has a licensing authority, DC, Virginia and Illinois included.
