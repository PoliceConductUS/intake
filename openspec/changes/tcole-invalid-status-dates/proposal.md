## Why

2,270 agencies store `status_date` 1899-12-31. TCOLE's workbook writes a missing `DATE_OFFICIAL` as the number 1 in a date cell, and intake reads that as a date. The owner's rule is that intake never stores a placeholder value: an invalid date is null.

## What Changes

- From: `toDate` keeps the leading `YYYY-MM-DD` of `DATE_OFFICIAL`, so serial 1 is stored as 1899-12-31, and a value that is not a date stops the transform.
- To: `statusDate` keeps a `DATE_OFFICIAL` only when it is a real calendar date after 1900-01-01. Every other value is null. The transform logs how many nonblank values became null.
- Reason: no placeholder dates in the database.
- Impact: on the next TCOLE import, 2,270 agencies change `status_date` from 1899-12-31 to null. Nothing else changes.

## Capabilities

### Modified Capabilities

- `agency-status`: TCOLE stores an invalid `DATE_OFFICIAL` as a null `status_date`.
