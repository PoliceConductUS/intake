# Verification Report

**Change:** `source-set-labels`  
**Date:** 2026-12-15  
**Verifier:** Codex, with independent implementation and documentation review

| Dimension    | Result                                                                                  |
| ------------ | --------------------------------------------------------------------------------------- |
| Completeness | 30/30 tasks; live preview verification passed.                                          |
| Correctness  | 18 requirements reviewed; data, automated, and live checks pass.                        |
| Coherence    | Implementation follows the approved design; stale scope/default descriptions corrected. |

## 1. Structural validation

`npx openspec validate --all --json`: exit 0; 74 items passed, none failed. `npx openspec validate source-set-labels --strict`: exit 0.

The verification prechecks found 163 commits beyond `origin/main` and completed implementation tasks. This is verification of implemented work, not a planning-only change.

## 2. Task completion

All 30 tasks are complete. Task 11.3 passed against the deployed PR #58 preview. Website final-head validation and CI pass. Intake implementation head `1976beb` passed full validation and all four CI checks. The final documentation commit and its intake validation/CI are still pending; those results will be recorded in the linked PRs before reporting completion.

### Current validation

- Runtime: Node `v26.13.1` and npm `11.20.0` through `mise`.
- Fresh `npm ci` completed in both task worktrees. All 357 installed intake packages and 553 installed website packages matched their lockfile versions, allowing the existing equivalent `v` prefix on `namecase`. Both root dependency audits and the website Forms API audit reported zero vulnerabilities.
- Intake `npm run validate` on `1976bebbd3b1f9bd53c5dac02d3c54674d1bf129`: exit 0 after the Supabase CLI update to `3.6.0`; formatting, typecheck, 240 test files / 2,750 tests, build, and 74 OpenSpec items passed. No tests skipped.
- Website `npm run validate` on `1787452757735078df680ad7b7f46fa91a765939`: exit 0; formatting, ESLint, SQL lint, Astro types, shell, the 37-table schema contract, 52 OpenSpec items, personal-data scan, 594 Node tests, and 286 browser tests passed. No tests skipped. Astro checked 379 files with zero errors, warnings, or hints.
- The nine focused intake correction tests and 17 website annotation unit tests passed, with no skips. Independent review found no implementation defect.
- Website `npm run build` on frontend head `4a71d5c5eaa21b3de5fc39fefc8af8b119da5490`: exit 0; 176,508 HTML pages rendered, 12,473 search pages indexed, no inline CSS, critical CSS validation passed, and release integrity checks passed. All 176,206 published database paths have generated HTML. The four sitemap files contain 176,351 unique URLs, all with generated HTML.

Final-head validation and CI results will be recorded in [intake PR #99](https://github.com/PoliceConductUS/intake/pull/99) and [website PR #58](https://github.com/PoliceConductUS/policeconduct.org/pull/58). Validation will run again after committing this report; these records identify the final commit rather than embedding a self-referential commit hash here.

### Data evidence for section 11

- Texas's earlier coordinate, parent-agency, and place corrections were already resolved. Generation produced `000020`, which changes only one existing future-date warning's validation-day text from `2026-12-14` to `2026-12-16` (UTC). It changes no source value.
- Oregon's latest input was a four-person targeted snapshot. It omitted every agency carrying the 51 remaining correction notes, so its initial empty diff did not prove those notes were resolved.
- Staged the retained full Oregon acquisition through `data acquire --from-local`. Used the existing `transformOneSource` stage with `["Agencies"]`, followed by normal `data generate` and `data up`. The full snapshot had one older personnel name; filtering to agencies prevented any personnel rollback.
- Canonical inspection of `000021` found exactly 51 `DataAnnotationUpdate` mutations across 26 agencies: 20 latitude, 20 longitude, and 11 location notes. Every mutation changes only `status` from `active` to `resolved`; existing annotation IDs and evidence remain.
- After applying `000021`, no active correction remains for `latitude`, `longitude`, `parent_federal_agency_id`, or `location_path_id`. Other active corrections remain at 172. Total resolved corrections increased from 22 to 73; error and warning counts did not change.
- Texas and the full Oregon agency input each generated an empty repeat diff. Restored Oregon's newer targeted acquisition through the CLI, ran its normal transform, and confirmed another empty generate. The latest source input therefore retains the newer personnel evidence.
- `data verify`: exit 0, all applied entries verify. The shared database was not reset. Final local data version: `000021`.

### Live preview evidence

The complete preview deployment exited 0 with 25,647 redirects. Live pages identify frontend commit `4a71d5c5eaa21b3de5fc39fefc8af8b119da5490` and data version `000021`; the later website commit `1787452757735078df680ad7b7f46fa91a765939` changes only CloudFront response-header configuration, not those frontend files.

- [Chicago U.S. Postal Inspection Service](https://pr-58.preview.policeconduct.org/il/cook-county/chicago/u-s-postal-inspection-service-17b7ab/): HTTP 200, no source-data annotation section. Chromium screenshot inspection confirmed the page renders without the removed notes.
- The Washington HHS inspector-general page still shows its unrelated phone correction: "Replace the all-zero placeholder with the saved contact number."
- `/mn/licensing-authority/`: HTTP 200, 532 action-detail rows.
- `/civil-litigation/`, `/civil-litigation/federal/`, and `/civil-litigation/mn/` each return 301 to the expected preview-host destination, which returns 200.
- Live Chromium checked the actual `Document-Policy: js-profiling` header and reported no page or console errors. No response interception was used for the final run.

The screenshot also shows a status date of December 31, 1899. This separate source-date question is not evidence of a correction-note failure; no guessed replacement or date-filtering policy was introduced. It is called out in the PR for source review.

### Diagnostics and coverage accounting

- Initial focused integration setup could not pull the PostGIS image for ARM64. Pulled the existing image with `--platform linux/amd64` and reran the unchanged tests: all nine passed. The four initially skipped integration tests ran successfully afterward.
- Resolved the website's semver vulnerability with `7.8.6`. Updated Astro to `7.5.2` and the intake Supabase CLI to `3.6.0`, within the existing declared ranges, after their update notices appeared. Fresh installs, audits, lockfile checks, and validation followed.
- GitHub push notices describe vulnerabilities on the repositories' default branches. They do not report the dependency state of these unmerged PR heads; audits of the current intake, website, and Forms API lockfiles reported zero vulnerabilities.
- Website validation on `18ee255` failed an assertion requiring active location corrections. That assumption contradicted the approved cleanup. Commit `4a71d5c` instead requires no corrections for the four approved fields and retains CSV field/message visibility and internal-location-ID redaction in the existing fixed unit fixture. Independent review passed; the full rerun passed.
- The successful website run logged 63 router warnings from tests deliberately requesting absent or unpublished paths. Those tests assert the 404 responses. Forms error logs came from explicit failure fixtures. No unexpected warning was left unresolved, and no test, rule, assertion, or diagnostic was disabled.
- Oregon transform findings describe retained source-data problems and exclusions; they were not suppressed or treated as build failures.
- The preview upload was resumed with a temporary 64-request AWS CLI configuration after a slow transfer at the default concurrency. The release guard then rejected macOS `dist/.DS_Store` metadata added after build completion. Moving that metadata file out of the build restored the original fingerprint; the unchanged release passed verification before the upload resumed. A second metadata file appeared during the transfer and was also preserved outside the build; Finder had no build-folder window open when inspected. No guard was disabled and no fingerprint was re-recorded.

- Live Chromium initially exposed a missing document policy for the already-enabled Sentry browser profiler. Added `Document-Policy: js-profiling` to the existing production and preview header-policy definitions. Terraform format and validation passed. State/account guards passed, the live target matched state, and its only associated distribution was preview. The reviewed saved plan changed exactly one preview policy in place, adding only that header: zero creates, replacements, or destroys. Applied through the guarded wrapper; production was not applied. The targeting warnings describe this deliberate preview-only scope, not whole-stack reconciliation; broader state recovery remains outstanding.
- Terraform initially could not start providers because the mise-configured relative temporary directory did not exist under the stack directory. Running Terraform with an absolute temporary directory fixed provider startup; no provider or validation rule was changed.
- A controlled browser experiment adding the missing header saw one HTTP 429 without identifying its service. A diagnostic rerun captured no failed HTTP responses or browser errors; the final unmodified live test also passed. No error filter or assertion was removed.

## 3. Delta spec sync state

| Capability                  | State      | Detail                                                                     |
| --------------------------- | ---------- | -------------------------------------------------------------------------- |
| `source-set-labels`         | Needs sync | New capability remains in this active change.                              |
| `mn-post-discipline-orders` | Needs sync | Main spec still has the earlier Discipline requirement names and behavior. |
| `artifacts-database-import` | Needs sync | Main spec does not yet include the four-field correction-note requirement. |

Sync the deltas when archiving this change. No archive or merge was performed during this verification.

## 4. Design, specs, and implementation coherence

Reviewed all 18 added or modified requirements; the two renamed Minnesota requirements also have modified bodies. Implementation follows the approved source-owned labels, one license-action design, and correction-note scope.

| Requirement group                                                            | Implementation and evidence                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Label storage, explicit values, explanation references, and source ownership | Source-label migration, generated I/O, resolver registry, and `test/cli/database/source-set-labels.integration.test.ts`. Tests cover valid/invalid shapes, required explicit labels, empty labels, and unresolved explanations.                                                   |
| Texas and Oregon label rules                                                 | Their source transforms and `test/sources/gov/texas/tcole/transform.test.ts` / `test/sources/net/bpl-orsnapshot/www/public-inquiry-cj/transform.test.ts` cover 30/31-day boundaries, license types, Basic certification, adverse action lists, and explanations.                  |
| Minnesota actions and document details                                       | License-action migrations and `test/sources/com/site/my/mnitservices/post-license-search/transform.test.ts` cover multiple licenses, missing subjects, duplicate cases, document identity, unavailable documents, and preserved details.                                          |
| Counts and one authority-list row per action                                 | SQL integration tests and website licensing-authority tests cover distinct action counts, license-type lists, and published-person links. Earlier live data checks remain recorded in tasks 9 and 10.                                                                             |
| Blank and trailing-space decision text                                       | Read-only evaluation of the live validated constraint checked all seven detail columns against null, empty, whitespace-only, and trailing-space text: 28 cases matched the specified behavior.                                                                                    |
| Corrections to intake-filled values                                          | `property-corrections.ts`, `DataContext`, and `EntityFacade` preserve correction application/history while omitting the four public notes. Focused unit/integration tests, mutations `000020`/`000021`, empty repeat generation, and website annotation tests cover the behavior. |

Review found stale permanent-default wording in the proposal, design, and label spec. Commit `17fe59d` had already intentionally dropped label defaults after filling existing rows. The documents now describe that implemented decision. The proposal also now includes the approved section 11 scope rather than excluding all data-annotation work. No new behavior was added to resolve documentation drift.

The previously listed IO documentation issue is also resolved: `src/shared/io/README.md` and `src/cli/import/artifacts/io/README.md` now match the generator's 30 kinds and 90 mutation modules. Retired discipline kinds are removed, the three omitted current kinds are included, and the 11 singular / 19 plural-only split matches `RECORD_ENVELOPE_KINDS`. Independent review found no discrepancy.

## 5. Implementation signal

Correction implementation is committed in intake `f06e152`; tooling, documentation alignment, and local data task completion are committed and pushed in `1976beb`. Website dependency, annotation-test, and profiling-header fixes are committed and pushed through `1787452`. This report, the completed preview task, and the retrospective form the final verification records. Final clean-worktree, head, push, and CI evidence belongs in the two PR records linked above.

## 6. Front-door routing leak detector

No design files were found under `docs/superpowers/specs/`. This change's planning and verification artifacts remain under `openspec/changes/source-set-labels/`.

## 7. Deferred manual checks

No `[~]` deferred tasks appear in the plan. Task 11.3 is complete. Production release, broader infrastructure recovery, and the separate source-date question remain outside this correction-note change; none is represented as completed here.

## Overall decision

- [x] ✅ PASS
- [ ] ⚠️ PASS WITH WARNINGS
- [ ] ❌ FAIL

**The approved implementation is verified.** Intake implementation `1976beb` and final website head `1787452` pass full validation and CI; data, build, sitemap, and live preview checks pass. The final intake documentation commit must still pass its hook, a full validation rerun, and CI before completion is reported. Its exact SHA and results will be recorded in both PRs rather than embedding a self-referential hash here. Neither PR has been merged, no change has been archived, and no production deployment was performed.
