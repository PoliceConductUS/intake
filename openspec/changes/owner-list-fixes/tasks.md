## 1. Owner rulings of 2026-12-22

- [x] 1.1 SerpApi `com/serpapi/landing-page-search` keeps no page database IDs: officers keyed by page path, agency_personnel rows by officer page path, agency key (the agency path, or `name:<agency name>` for an agency with no page), and the start date and title the page shows for the row (owner, 2026-12-22); published news drops `data-agency-assignment-id` and carries each officer's `data-agency-key`, `data-start-date` and `data-title`: the officer's row's agency key (the agency path, or `name:<agency name>` for an agency with no page), start date and title as the profile page shows them, which join a republished officer to their row (owner, 2026-12-22); two rows that share all four stop the read.
- [x] 1.2 `test/cli/transform/completion.test.ts` "reads the acquisition it is given, and generate still needs the latest" runs `transformOneSource` on the older acquisition with a fixture transform and checks the Artifacts it writes; `test/cli/transform/load-source-module.test.ts` "fails when the module has no transform export" asserts the exact error.
- [x] 1.3 Remove `excludedRecords` from `runImportArtifactsCommand`, `ImportArtifactsCommandInput` and `src/cli/import/artifacts/README.md`.
- [x] 1.4 MN POST: null is no data, cited with its date in `transform.ts`, the source README and tests; test a null `activeEmployment` `agencyName`.
- [x] 1.5 Clearinghouse: check `filing_date` and `filing_year` on saved cases only, with tests for a saved case and for each kind of case that is not saved; update the source README and `shared-officer-matching` design and tasks.
- [x] 1.6 Submissions: a key that starts with `officers[` and is not `officers[N][field]` stops the transform, with tests and the source README.
- [x] 1.7 Submissions: `VerifySchema` allows the forms Lambda's `submissionKey` and `lastResentAt`, with a test of a record shaped as the Lambda writes it after a resend and the confirmation, and one resent but not confirmed.
- [x] 1.8 CourtListener: copies of one docket compared without parties (union of distinct names, first file's first; another field differing still stops); a personnel record links to a case once, for its first matching name, the later name unmatched. Tests for a name changed, added or missing, a repeated name, no list vs empty, another field differing, two names matching one record, and two names matching different records; update the source README and the `courtlistener-agency-search` spec.
- [x] 1.9 CourtListener: check that a docket's agencies are in one state after matching, only for a docket with a linked officer; a two-state docket with no officer linked is left out with the no-officer log line. Tests for both and for matching with all the docket's agencies; update the source README, the `courtlistener-agency-search` spec and this proposal.

## 2. Verification

- [x] 2.1 `mise exec -- npx openspec validate owner-list-fixes --strict`.
- [x] 2.2 `npm run validate` through the pre-commit hook on the commit of this change.
