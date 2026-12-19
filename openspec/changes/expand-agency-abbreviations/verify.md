# Verification

Run on 2026-12-19 against the local database.

| Source                                         | Entry  | Names changed |
| ---------------------------------------------- | ------ | ------------- |
| `gov/texas/tcole`                              | 000023 | 1,297         |
| `com/site/my/mnitservices/post-license-search` | 000024 | 3             |
| `gov/texas/tcole` (CSCD)                       | 000026 | 58            |

- All 4,318 agencies kept their `slug` and `status` through entry 000026. Every one of its 58 name changes is a CSCD name, and no stored name contains "CSCD".
- The names before each change stay in `public.agency_alternate_name`.
- policeconduct.org: no test asserts an abbreviated agency name; its full `npm run validate` passed against this data before entry 000026.
