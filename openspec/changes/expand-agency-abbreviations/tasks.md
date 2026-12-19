## 1. Name rule

- [ ] 1.1 Write failing tests in `test/import/artifacts/case-normalization.test.ts` for every row of the `design.md` word table, each context rule for "Comm." and "Tech.", and the names left as written ("St.", "No.", "Inc.", acronyms), using the spec's scenario names.
- [ ] 1.2 Extend `src/cli/import/artifacts/case-normalization.ts:expandAgencyAbbreviations` with the word table and context rules; the two existing rules become table rows.
- [ ] 1.3 Add a test in `src/cli/transform/personnel-resolver.ts`'s tests: a source agency name "Harris Co. Const. PCT. 4" matches a stored "Harris County Constable Precinct 4".

## 2. Slugs

- [ ] 2.1 Add a test for `agency-personnel-resolvers.ts:agencySlugResolver`: an existing agency whose name changes only by expansion keeps its established slug; a new agency gets a slug from its expanded name.

## 3. Data

- [ ] 3.1 Run `data generate` for each source that emits Agency records (`gov/texas/tcole`, `com/site/my/mnitservices/post-license-search`, `net/bpl-orsnapshot/www/public-inquiry-cj`, `org/wikipedia/en/us-federal-law-enforcement-agencies`, `org/policeconduct/manual`); record in `verify.md` the number of agency name changes per source and the full list of old and new names, and confirm the entries change no `slug`.
- [ ] 3.2 Owner reads the name list before `data up`.
- [ ] 3.3 `data up`; check that no agency slug changed (compare `slug` for every agency before and after).

## 4. Downstream

- [ ] 4.1 In policeconduct.org, find tests and fixtures that assert an abbreviated agency name (`git grep -nE "Co\\. |Const\\.|PCT\\.|Dist\\.|Atty"` under `tests/`) and update them in a policeconduct.org branch.

## 5. Validation

- [ ] 5.1 `npm run validate` and `npx openspec validate expand-agency-abbreviations --strict` on the final head.
