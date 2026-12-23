## Why

The owner ruled on open review items on 2026-12-22, and then on four more (traits, SerpApi keys, submitter text, a complaint with no date). Most of them change or pin behavior of intake sources and the import command, so the code, the docs and the specs must say the same thing.

## What Changes

- Clearinghouse transform: the filing date and filing year are checked against the acquire's shape (`sources/net/clearinghouse/api/case-shape.ts`) only for a case that is saved: one written into the transform output as a civil case (ruling E). A wrong-type filing date or year is never read as no filing date. A case that is not saved and has a filing date or filing year of the wrong type is left out as before, with no error. This restores the 2026-12-21 rule and replaces the earlier 2026-12-22 reading that checked every case. Every other field is still checked for every case.
- Submissions: a `payload.data` key that starts with `officers[` but is not `officers[N][field]` (`N` a number with no leading zero, `field` one of `name`, `badge` and `department`, the fields the officer schema reads), such as `officers[0][first_name]`, `officers[00][name]` or `officers[0]`, stops the transform (submissions are read there), naming the submission and, when it can be read, the officer's index, (owner, 2026-12-22: stop on invalid input). Before, such a key was dropped with no error.
- Submissions: an entry of the `officers` list with any field but `name`, `badge` and `department`, such as `traits`, stops the transform (owner, 2026-12-22: there are no traits).
- Complaint summaries: a chosen complaint with no calendar date stops the import, naming the case; the `complaint-no-date` finding and its `retrieval_failed` state are removed (owner, 2026-12-22).
- Submissions: errors and log lines may hold submitter text (owner, 2026-12-22); the comments and README that said only three errors do are removed.
- MN POST (`com/site/my/mnitservices/post-license-search`): a field that is null holds no data, the same as a missing field; a field of another type is a changed shape that stops the transform. The code already reads null this way; comments, the source README and tests now cite the dated ruling, and a test covers a null `agencyName` in an `activeEmployment` row.
- Submissions: `VerifySchema` allows `submissionKey` (absent on records written before the forms Lambda stored it) and `lastResentAt`, the two verify-record fields the forms Lambda writes that it rejected; `StatusSchema` already matches the Lambda's status write.
- CourtListener transform: copies of one docket are compared without their parties; any other field that differs stops the transform with `docket <ID> in <file> is different from the same docket in <file>.` The case has every distinct party name of every copy, the first file's names first, then new names of later files in file order. A personnel record is linked to a case once, for the first name that matches it; a later name matching the same record goes unmatched (owner, 2026-12-22).
- CourtListener transform: the check that a docket's agencies are all in one state runs after matching. A docket with no party linked to agency personnel is left out and logged as before; only a docket with a linked officer stops on agencies in different states, with `docket <ID> is in the files of agencies in different states: <states>.` Matching still uses all the docket's agencies (owner, 2026-12-22). Before, docket 70690738 (agencies in WA and OR, no officer party) stopped every transform.
- **BREAKING** (internal API): the `excludedRecords` option of `runImportArtifactsCommand` and `ImportArtifactsCommandInput` is removed. The import never read it; the transform applies exclusions.
- Tests only: the "Older acquisition" test in `test/cli/transform/completion.test.ts` runs `transformOneSource` end to end on the older acquisition with a fixture transform, and the "Missing run export fails early" test in `test/cli/transform/load-source-module.test.ts` asserts the exact error.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release-page-updates`: landing page search keeps no database IDs.
- `courtlistener-complaint-summaries`: a complaint with no date stops the import.
- `officer-matching`: Clearinghouse filing-date check on saved cases only; submission officer keys that are not `officers[N][field]` stop the transform.
- `mn-post-discipline-orders`: a null MN POST field holds no data.
- `courtlistener-agency-search`: copies of one docket are compared without their parties, the case has every distinct name of every copy, and a personnel record links to a case once, for its first matching name; the one-state check runs after matching, for dockets with a linked officer only (owner, 2026-12-22).

## Impact

- Code: `sources/net/clearinghouse/api/transform.ts`, `sources/org/policeconduct/submissions/submissions.ts`, `src/cli/import/artifacts/config.ts`, `src/cli/import/artifacts/index.ts`, comments in `sources/com/site/my/mnitservices/post-license-search/transform.ts`, `sources/com/courtlistener/www/api/transform.ts`.
- Docs: the READMEs of those sources and of `src/cli/import/artifacts/`; the CourtListener README and `openspec/changes/courtlistener-agency-search/specs/courtlistener-agency-search/spec.md`; `openspec/changes/shared-officer-matching/design.md` and `tasks.md` record the Clearinghouse ruling.
- No migration, no data reset, no generated type refresh. A later transform of Clearinghouse can save no case that it did not save before; a submission with a malformed `officers[` key now stops its transform.
- `com/serpapi/landing-page-search`: officers are keyed by page path and agency_personnel rows by officer page path, agency key (the agency path, or `name:<agency name>` for an agency with no page), and the start date and title the page shows for the row (owner, 2026-12-22); two rows that share all four stop the read; `roster.json` and `state.json` hold no page database IDs, and published news carries no `data-agency-assignment-id` (owner, 2026-12-22). These files, saved page data and publication checkpoints are read through strict zod shapes whose agency_personnel references must be keys, so one written with database IDs stops the daily run with an error that names the file and says to delete it; the README lists every saved object to delete from the private bucket once, after the pending batch is empty. On a page this source published, a news officer has no row ID; the officer's page path and `data-agency-key`, `data-start-date` and `data-title`: the officer's row's agency key (the agency path, or `name:<agency name>` for an agency with no page), start date and title as the profile page shows them, make the agency_personnel row's key (owner, 2026-12-22). An officer missing any of them, or whose four values name no row, stops the read.
