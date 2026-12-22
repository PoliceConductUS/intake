## 1. Owner rulings of 2026-12-22

- [ ] 1.1 SerpApi `com/serpapi/landing-page-search` keeps no canonical IDs or published-page database IDs in its saved state. Blocked: needs a design decision (which key replaces the page's `/Personnel/` identifier and `data-agency-assignment-id` in `roster.json` and `state.json`, and whether the pages it publishes keep `data-agency-assignment-id`). Not built here.
- [x] 1.2 `test/cli/transform/completion.test.ts` "reads the acquisition it is given, and generate still needs the latest" runs `transformOneSource` on the older acquisition with a fixture transform and checks the Artifacts it writes; `test/cli/transform/load-source-module.test.ts` "fails when the module has no transform export" asserts the exact error.
- [x] 1.3 Remove `excludedRecords` from `runImportArtifactsCommand`, `ImportArtifactsCommandInput` and `src/cli/import/artifacts/README.md`.
- [x] 1.4 MN POST: null is no data, cited with its date in `transform.ts`, the source README and tests; test a null `activeEmployment` `agencyName`.
- [x] 1.5 Clearinghouse: check `filing_date` and `filing_year` on saved cases only, with tests for a saved case and for each kind of case that is not saved; update the source README and `shared-officer-matching` design and tasks.
- [x] 1.6 Submissions: a key that starts with `officers[` and is not `officers[N][field]` stops the transform, with tests and the source README.

## 2. Verification

- [x] 2.1 `mise exec -- npx openspec validate owner-list-fixes --strict`.
- [x] 2.2 `npm run validate` through the pre-commit hook on the commit of this change.
