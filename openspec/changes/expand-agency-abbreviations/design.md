## Context

`resolver-kit.ts:agencyNameResolver` resolves every imported agency name as `titleCase(expandAgencyAbbreviations(name))`. `src/cli/transform/personnel-resolver.ts` uses `expandAgencyAbbreviations` to match a source's agency name to a stored agency. Today the function expands two patterns. Of 4,318 agencies in the dev database, 1,301 names still contain an abbreviation; most are Texas constable, attorney and district offices from TCOLE ("Harris Co. Const. PCT. 4", "Cameron Co. Dist. Atty.'s Office").

## Goals / Non-Goals

**Goals:**

- Every abbreviation in the word table below is spelled out in stored agency names.
- An existing agency keeps its slug.

**Non-Goals:**

- Changing names that use "St." or "No.", acronyms, or any other text in the name.
- Changing the CourtListener, YouTube or Clearinghouse acquire rules. They read the stored name and work better with it.
- Renaming slugs to match new names.

## Decisions

### 1. Word table

Each abbreviation expands when it is a whole word followed by a period, in any case.

| Abbreviation  | Expansion     | Count in dev |
| ------------- | ------------- | ------------ |
| Co.           | County        | 1,118        |
| Const.        | Constable     | 797          |
| PCT., Pct.    | Precinct      | 794          |
| Atty., Att.   | Attorney      | 214          |
| Dist.         | District      | 201          |
| Univ.         | University    | 29           |
| Inv., Invest. | Investigation | 20           |
| Dept.         | Department    | 12           |
| Mun., Munic.  | Municipal     | 10           |
| Crim.         | Criminal      | 6            |
| Reg.          | Regional      | 6            |
| Intl.         | International | 6            |
| Util.         | Utility       | 4            |
| Auth.         | Authority     | 2            |
| Div.          | Division      | 2            |
| Supv.         | Supervision   | 1            |
| Corr.         | Corrections   | 1            |
| Mt.           | Mount         | 1            |
| Cont.         | Control       | 1            |
| Deten.        | Detention     | 1            |
| Ed.           | Education     | 1            |
| Enf.          | Enforcement   | 1            |
| Hosp.         | Hospital      | 1            |
| Off.          | Office        | 1            |
| Supp.         | Supply        | 1            |
| Tex.          | Texas         | 1            |
| Volun.        | Volunteer     | 1            |

The existing "Co. Sheriff" and final "Dept." rules become rows of this table.

### 2. Context rules

| Abbreviation | Context                                    | Expansion      | Example                          |
| ------------ | ------------------------------------------ | -------------- | -------------------------------- |
| Comm.        | before "College", "Supv." or "Supervision" | Community      | "Mclennan Comm. College"         |
| Comm.        | before "Center"                            | Communications | "Southwest Reg. Comm. Center"    |
| Comm.        | before "on"                                | Commission     | "Texas Comm. on Jail Standards"  |
| Tech.        | after "Career &"                           | Technical      | "Academy of Career & Tech. S.D." |
| Tech.        | before "Academy"                           | Technology     | "San Antonio Tech. Academy"      |

"Comm." or "Tech." in any other context stays as written.

The acronym CSCD is spelled out as "Community Supervision and Corrections Department" (owner, 2026-12-19). 58 names use it; readers outside the courts do not know it.

### 3. Left as written

"St." (Saint in place names: "St. Paul", "St. Marys"), "No." ("Water District No. 1"), "Inc.", and every other acronym, such as I.S.D., S.D., U.S. and DPS.

### 4. Slugs

`agency-personnel-resolvers.ts:slugResolver` returns the slug the database or the canonical slug cache holds for an existing agency, and derives a slug from the name only for a new one. The change adds a test: an existing agency whose name changes only by expansion keeps its slug. A new agency's slug is derived from its expanded name.

### 5. Duplicates

Applying the rule to the 4,318 agencies in the dev database (2026-12-19) changes 1,301 names. It makes one name that two agencies at the same location newly share: TCOLE records 453020 "Texas Comm. on Jail Standards" (active, 16 staff) and 999777 "Texas Commission on Jail Standards" (inactive, no staff) both become "Texas Commission on Jail Standards" at `/tx/travis-county/austin/`. This is the Bulverde case of open question 1: the inactive record has no page, so nothing changes. The 52 names already shared stay shared.

Matching in `personnel-resolver.ts` compares a source name, expanded, with stored names. Its helper for the stored word order (`storedAgencySpelling`, before this change `shortenedAgencyTerms`) now produces "<county> county constable precinct <n>" instead of "<county> co const pct <n>", because stored names are expanded.

## Risks / Trade-offs

- 1,301 agency names change on the site at once. URLs do not change.
- Acquire caches miss for changed names: the next CourtListener acquire searches those agencies again (for example "Harris County" for the constable offices), so it takes longer and returns new dockets. Johnson v. Ferguson is expected to be found under Harris County Constable Precinct 4.
- policeconduct.org's `npm run report:coverage` (`src/lib/coverage/classify-held-agencies.js`) gives each Texas agency a type by joining its stored name to the TCOLE roster names in `src/lib/coverage/data/tcole-department-types.json`. After the expansion, about 1,300 Texas agencies no longer match a roster name and the report lists them as "not in source roster". No page and no test depends on this join. The file names the fix: carry TCOLE's department number through intake instead of joining on the name; that is a separate change.
- A table row can be wrong for one name. The dev run lists every changed name (`verify.md`) for the owner to read before the change merges.

## Open Questions

These came up while checking that the expansion creates no new shared names. None blocks this change; each is a separate data fix.

1. **Bulverde Police Department has two TCOLE records at one place.** TCOLE department 91602 is inactive since 2001-02-01 with no staff; department 91206 is active since 2004-10-04 with 28 staff. Both are in `public.agency` at `/tx/comal-county/bulverde/`. The site builds no page for 91602 (slug `bulverde-police-department-al9vue` returns 404), so it is not on the site. Owner (2026-12-19): an agency with no page is not on the site, which is the intent; nothing to change.
2. **Federal agencies from Oregon have no parent.** The Oregon DPSST source (`net/bpl-orsnapshot/www/public-inquiry-cj`) stores U.S. Marshals Service (`USMS`, slug `u-s-marshals-service`) and U.S. Secret Service (`USSS`, slug `u-s-secret-service`) at Portland with no `parent_federal_agency_id`. TCOLE stores the same two agencies with a parent. Owner's rule (2026-12-19): the Oregon source and every other source set the parent federal agency on a federal agency, as TCOLE does. That needs its own change.
3. **Two TCOLE agencies have the center of a wrong place as their point.** Buffalo Police Department (TCOLE 289201, PO Box 219, ZIP 75831) has the point 33.5326556, -101.7079523, the stored center of Buffalo Springs Lake in Lubbock County; the city of Buffalo is `/tx/leon-county/buffalo/`. Dayton Police Department (TCOLE 291204, 2004 N Cleveland St, ZIP 77535) has 30.1446124, -94.8208321, the stored center of Dayton Lakes; the city of Dayton is `/tx/liberty-county/dayton/`. These are not geocoder results: both points arrived with the agencies in entry 000007 and are reused from the coordinate cache, so the geocoder is not called for them, and place containment passes because a place's center lies inside that place. On 2026-12-19 the Census geocoder returned no match for either address, singly or in a batch. How to replace the two points is open.
