## 1. Stored shape

- [x] 1.1 Migration `20261213000000_source_set_labels.sql`: `licensing_authority_explanation`, `labels_valid`, `labels` on `license_action` and `agency_personnel`; SQL tests for the shape scenarios.
- [x] 1.2 Add `LicensingAuthorityExplanation` to the entity spec generator, resolver registry and `data reset`; regenerate the I/O modules, `entity-specs.ts` and `docs/data-request-format.md`.
- [x] 1.3 `labels` resolver: resolve each `explanation_id` source name, resolve-or-fail; tests.

## 2. TCOLE

- [x] 2.1 Tests first: action labels, wait label at 30 and 31 days, license before start, other license type, explanation emitted.
- [x] 2.2 Read Tex. Occ. Code § 1701.301, § 1701.310 and § 1701.405; write the explanation text and citations.
- [x] 2.3 Implement in `transform.ts`; log labeled counts; update the README.

## 3. Oregon

- [x] 3.1 Tests first: higher-level, no-Basic and within-30-days scenarios, explanation emitted.
- [x] 3.2 Read ORS 181A.490 and the DPSST rules it names; write the explanation text and citations.
- [x] 3.3 Implement; update the README.

## 4. Minnesota

- [x] 4.1 Emit `labels: []`; update the test and README.

## 5. Withdrawn work

- [x] 5.1 Mark `supply-site-display-data` tasks 3.1-3.3 and its `license-action-types` capability withdrawn, pointing to `source-set-labels`.

## 6. Data

- [x] 6.1 Apply the migration; transform, generate and `data up` TCOLE, Oregon and Minnesota; check the label counts and John Wolter's Administrative Hold.
- [x] 6.2 Generate the three sources again; confirm an empty diff. TCOLE and Oregon: empty. Minnesota: two `CoverageLinkUpdate` mutations that cancel out, because two Minnesota records share one document URL with different titles and dates; this predates this change and waits on the owner's rule for a shared document URL. Resolved by the shared document rule (section 9): on 2026-12-13 all three sources, Minnesota included, generated an empty diff.

## 7. Website (PR #58)

- [x] 7.1 Schema contract; label badges with explanation links on the personnel page; explanations on the licensing authority page. Mark `surface-license-discipline-data` task 4.3b withdrawn.
- [x] 7.2 Rebuild and redeploy `pr-58`; check John Wolter's page, an Oregon officer with a wait label, and the TCOLE and Oregon authority pages.

## 8. Validation

- [x] 8.1 `npx openspec validate source-set-labels`; `npm run validate` on the final heads of both repos.

## 9. One design for license actions (owner approved 2026-12-13)

- [x] 9.1 Owner answers the open questions in `design.md`, "One design for license actions".
- [x] 9.2 Migration `20261214000000_license_action_details.sql`: license action details on `license_action`; drop `discipline` and `discipline_agency_personnel`; `adverse_action_count` replaces `discipline_count` in the counts views; SQL tests. Remove the `Discipline` kinds from the generator and regenerate.
- [x] 9.3 Minnesota: POST disciplinary actions as `LicenseAction` with details and labels; shared document links; tests first; README.
- [x] 9.4 TCOLE and Oregon adverse lists; tests first; READMEs.
- [x] 9.5 `data reset` on the local database; check label counts, the PB 21-011 link, and an empty repeat generate for all three sources. Done 2026-12-13: adverse actions Texas licensing 11,035, Oregon 637, Minnesota 539; the PB 21-011 link is titled "Revocation Order PB 21-011", dated 2021-03-11; the Dean Albers license action has no document link and carries the finding; all three repeat generates appended nothing; `data verify` passes.
- [x] 9.6 Website (PR #58): schema contract; one license history timeline with license action details; authority page action list; "Adverse actions" counts; remove `PersonnelDiscipline`; e2e tests; mark the `surface-license-discipline-data` discipline tasks superseded. Done in policeconduct.org `420b26d`; `npm run validate` exits 0 (286 e2e passed, 0 skipped).
- [x] 9.7 `npm run validate` on both heads; redeploy `pr-58`; check a Minnesota, a Texas and an Oregon officer page and the three authority pages. Done 2026-12-14: policeconduct.org `420b26d` published at pr-58 with 25,647 redirects; Minnesota, Texas and Oregon officer pages show license history with Adverse Action labels; the Minnesota authority page lists 539 license actions; sampled redirects return 301 to pages that load. A build first failed on database shared memory; fixed by intake `9bff5fa`.

## 10. Count and list a Minnesota license action once (owner approved 2026-12-14)

- [x] 10.1 Migrations `20261214000000_license_action_details.sql` and `20261214010000_license_action_detail_statistics.sql`: `adverse_action_count`, `license_action_count` and `record_count` count a license action with a case number once per person: its copies on the person's licenses match in every published field (action, dates, case number, document and decision details); new view `site_licensing_authority_license_action` with `license_types`; check `license_action_details_not_blank` rejects only blank text; statistic `license_action_detail_count`; SQL tests first.
- [x] 10.2 Minnesota transform: a document that could not be downloaded and is cited by license actions with different case numbers leaves every citing action without `document_url` and with a `license-action-document-unavailable` finding whose message gives the download failure reason; finding codes `license-action-document-unavailable` and `document-belongs-to-another-license-action`; "license action" in messages and README; tests first.
- [x] 10.3 Website (PR #58): the licensing authority page's "License action details" list reads `site_licensing_authority_license_action` and shows each license action once with its license types; the personnel page's summary text "Details"; `LicenseActionDetails` component and loader names; e2e tests.
- [x] 10.4 `data reset` on the local database; `npm run validate` on both heads; redeploy `pr-58`; check the Minnesota authority page count and list and a Minnesota officer with two licenses live. Done 2026-12-14: intake `754c2d1`, policeconduct.org `d595bb6` published at pr-58; Minnesota counts 532 adverse actions and lists 532 license actions (PB24-049's two source records with their own documents stay two); Texas 11,035 and Oregon 637 unchanged; repeat generate empty for all three sources; `data verify` passes; a license action on two licenses lists once as "Part Time Peace Officer, Peace Officer".

## 11. Corrections to values intake fills in

- [x] 11.1 `src/shared/io/property-corrections.ts`: a correction to `latitude`, `longitude`, `parent_federal_agency_id` or `location_path_id` applies without a `correction` annotation (owner, 2026-12-14); test first. Implemented in `f06e152`; focused verification on 2026-12-15: 9 tests passed, none skipped.
- [x] 11.2 Regenerate the affected sources; check that their earlier coordinate, parent agency and place notes are resolved and the repeat generate is empty; `data verify`. Done 2026-12-15: mutation `000021` resolves 51 Oregon notes across 26 agencies; Texas notes were already resolved. No active correction remains for the four intake-filled fields; 172 other active corrections remain. Texas, the full Oregon agency input, and the restored newer Oregon input all generate empty diffs; `data verify` passes. Mutation `000020` updates only one existing future-date warning's validation-day text.
- [x] 11.3 Redeploy `pr-58`; check that the U.S. Postal Inspection Service page in Chicago shows no coordinate or parent agency note. Done 2026-12-15: preview pages from website `4a71d5c`, data `000021`; the Chicago page has no correction-note section, an unrelated phone correction remains visible, Minnesota lists 532 action details, and three sampled redirects return 301 to live pages. Website `1787452` supplies the missing profiling header; only the preview policy was applied. Live Chromium checks pass with no page or console errors.
