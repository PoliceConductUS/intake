## Decisions

1. **What counts as valid.** A `DATE_OFFICIAL` is valid when it starts with `YYYY-MM-DD`, that day exists, and it is after 1900-01-01. Excel cannot hold an earlier date, and serials 0 and 1 read as 1899-12-30 and 1899-12-31 (Excel shows serial 1 as 1900-01-01), so the cutoff drops only placeholders.
2. **Scope.** Only `DATE_OFFICIAL`. The other date columns hold no serial 0 or 1 in the 2025-02-10 workbook, and a bad value there still stops the transform.
3. **Text.** Text in `DATE_OFFICIAL`, including the `NULL` marker, is null instead of stopping the transform: the owner's rule covers any invalid date.
4. **Visibility.** One log line counts the nonblank values that became null. No finding per row: 2,270 findings would carry no information beyond the count.
