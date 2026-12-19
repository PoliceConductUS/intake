## 1. Rule

- [x] 1.1 Tests in `test/sources/gov/texas/tcole/transform.test.ts`: serial 1, serial 0, 1900-01-01, a day that does not exist, text and `NULL` give a null `status_date`; 1900-01-02 is kept. Remove `DATE_OFFICIAL` from the "is not a date" throw test.
- [x] 1.2 `sources/gov/texas/tcole/transform.ts:statusDate` replaces `toDate` for `DATE_OFFICIAL`; `buildAgencies` logs the count of nonblank values that became null.
- [x] 1.3 Update `sources/gov/texas/tcole/README.md`.

## 2. Data

- [ ] 2.1 Run the TCOLE transform and `data generate gov/texas/tcole`; record in `verify.md` the number of `status_date` changes and that every one is 1899-12-31 to null.
- [ ] 2.2 `data up`; confirm no agency has a `status_date` on or before 1900-01-01.
