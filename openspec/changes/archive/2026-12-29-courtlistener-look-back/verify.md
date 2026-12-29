# Verification

Run on 2026-12-19.

## Volume

Dockets the search returns, counted through the CourtListener API for the 25 agencies with the most staff and a random 50 of the rest:

| Agencies   | Filed since 2022-01-01 | Filed since the earliest active officer started |
| ---------- | ---------------------- | ----------------------------------------------- |
| 25 largest | 4,091                  | 16,774                                          |
| Random 50  | 2,418                  | 8,743                                           |

For all 3,422 agencies that is about 168,000 dockets before and 611,000 after, 3.6 times as many (95% interval 2.9 to 4.1).

## Data

The acquire ran with the new dates on 2026-12-19, and `data reset --no-acquire` rebuilt the local database from every saved acquisition on 2026-12-20. The reset finished with exit code 0, and all 22 entries are applied.

| Rows                   | Before | After |
| ---------------------- | ------ | ----- |
| `civil_cases`          | 817    | 1,978 |
| `civil_case_personnel` | 1,929  | 4,488 |

- The newest acquisition has 246,264 dockets. 2,289 fit an officer and make 1,970 cases with 4,470 links.
- 1,170 cases were added and 9 removed. 2,608 links were added and 49 removed.
- 48 of the 49 removed links, and all 9 removed cases, were links to an officer whose agency_personnel row started after the case was filed. The other is in ord:2:23-cv-01127: the party has the officer's former last name, and the Oregon data now has a new one.
- No link has an agency_personnel row that started after the case was filed, and every case has an officer.
- No slug of an agency or officer changed. The counts of `agency` (4,318), `personnel` (163,464), `agency_personnel` (217,052), `license`, `license_action` and `personnel_education` are the same.
- 613 cases have a complaint summary. The other 1,365 have the reason there is none: 1,109 `missing_copy`, 231 `pending`, 19 `available_unsummarized`, 6 `retrieval_failed`.
- `org/policeconduct/submissions` was not loaded, because `SUBMISSIONS_BUCKET_DIR` is not set. The 3 reviews come from `org/policeconduct/manual`.
