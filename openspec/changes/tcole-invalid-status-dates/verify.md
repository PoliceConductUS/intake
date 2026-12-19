# Verification

Run on 2026-12-19 against the local database, with commit a245b62.

## Tests

`npm run validate` passed in the commit hook: 240 test files, 2,806 tests, 72 OpenSpec items.

## Data

- `data transform gov/texas/tcole`: 2,270 `DATE_OFFICIAL` values are not valid dates and are stored as null; 3,743 agency candidates.
- `data generate gov/texas/tcole`: entry 000025, 2,240 `AgencyUpdate` mutations. Each sets only `status_date`, from 1899-12-31 to null, and its `data_source_values`.
- `data up`: 000025 applied.
- Comparison of all 4,318 agencies before and after: 2,240 `status_date` changes, every one 1899-12-31 to null. No `slug`, `name` or `status` changed.
- Agencies with a `status_date` on or before 1900-01-01: 0. The earliest is 1940-08-06; 1,252 agencies have a date and 3,066 have null.

The workbook has 30 more invalid dates than the database had agencies with one. Those 30 rows changed nothing in the database.
