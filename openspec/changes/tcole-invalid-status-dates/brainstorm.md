## Design Summary

TCOLE's workbook writes a missing `DATE_OFFICIAL` as the number 1 in a date cell, for 2,270 of its 3,906 departments; 270 more are empty. `readXlsx` (ExcelJS) reads serial 1 as 1899-12-31, and intake stored that as `agency.status_date`. The owner's rule: a `DATE_OFFICIAL` of 1, or any other invalid date, becomes null on import. Intake never stores a placeholder date.

## Alternatives Considered

### Option A: Treat only serial 1 as missing

- **Approach**: null when the value reads as 1899-12-31.
- **Why not**: the owner's rule covers any invalid date, and serial 0 (1899-12-30) and text are the same kind of error.

### Option B: Null for any value that is not a real date after 1900-01-01

- **Approach**: keep a real calendar date after 1900-01-01; null for everything else, including text that today makes the transform throw.
- **Pros**: one rule covers serials 0 and 1, impossible days and text. Excel holds no date before 1900-01-01, so no real date is lost.

## Agreed Approach

Option B, for `DATE_OFFICIAL` only. The other TCOLE date columns (`ST_DATE`, `END_DATE`, `DATE_AWARDED`, `ACTION_DATE`) hold no serial 0 or 1 in the 2025-02-10 workbook and keep their current rule: a value that is not a date stops the transform.
