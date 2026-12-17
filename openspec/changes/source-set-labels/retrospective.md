# Retrospective: source-set-labels

> Written: 2026-12-15, after the approved change passed verification.
> Intake implementation range: `b2bf76c..1976beb`.
> Worktrees: intake `site-data-from-intake`; website `ddl-openspec`.
> This records evidence at write-time. The final documentation commit and its validation/CI follow in PR #99; no merge or archive has occurred.

## 0. Evidence

- **Commit range:** intake `b2bf76c..1976beb`, 18 commits; website continuation `f8d9d58..1787452`, four commits. These ranges differ: the intake range covers this OpenSpec change, while the website range covers only this completion session.
- **Diff size:** intake +4,047 / -1,838 lines across 91 files; website continuation +1,514 / -238 across four files. Final verification records are not included in these committed-range measurements.
- **Tasks done:** 30/30 in `tasks.md`, including the live Chicago check.
- **Active hours:** not measured; elapsed time includes a long full build and upload and must not be represented as active effort.
- **Subagent dispatches:** two distinct independent review agents, with follow-up reviews; exact dispatch count was not retained.
- **New external dependencies:** no new direct dependency requested by this continuation. Existing dependency locks updated semver to 7.8.6, Astro to 7.5.2, and Supabase CLI to 3.6.0, including required transitive updates. Fresh installs and audits passed.
- **Bugs encountered post-merge:** not applicable; both PRs remain unmerged.
- **OpenSpec state:** all 74 intake items and strict `source-set-labels` validation passed. Archive validation is not applicable: archive was not authorized; three capability deltas await sync at archive.
- **Test coverage signal:** intake 240 files / 2,750 tests; website 594 Node and 286 browser tests, no skips in the successful full runs. The final website head `1787452` passes full validation and all six CI checks; intake implementation `1976beb` passes full validation and all four CI checks. Terraform format/validation and live browser verification pass. The final documentation commit still requires its hook, validation rerun, and CI; those exact-head results will be recorded in the PRs before reporting completion.
- **Data and release evidence:** mutation `000021` resolved 51 notes across 26 agencies; no active corrections remain for the four approved fields, while 172 other corrections remain. Three repeat generations were empty; applied checksums pass. Preview frontend `4a71d5c` / data `000021` has 176,508 HTML files and 25,647 redirects. All 176,206 published paths and all 176,351 unique sitemap URLs have HTML. The live browser check found zero page/console errors after the preview-only header fix.

Intake commit chain:

```text
fd4ffc7 docs(openspec): propose source-set labels and licensing authority hiring rules
f3994b6 docs(openspec): redesign source-set labels with authority explanations and hire-to-license data
17ab800 feat: source-set labels on license actions and assignments, and licensing authority explanations
17fe59d fix: require labels on new license actions and assignments
767ae80 fix: write YAML envelopes without aliases
cf5569b docs(openspec): record source-set labels data and website progress
f569c8b docs(openspec): record the pr-58 redeploy and final validation for source-set labels
0c6617c feat: one license action design for every licensing source
06d60f2 docs: record source-set-labels data reset and website checks
9bff5fa fix: give the planner statistics on license action order details
bc8ed7e docs: record source-set-labels pr-58 deploy check
8dee0cc docs: close source-set-labels repeat generate task
7e86eee fix: match a shared document's case number as a whole token
e1fc208 fix: read MN POST workbook shared strings with the zip reader
754c2d1 fix: count and list each license action once and keep license action terms
8b5f01c docs: close the license action once tasks
f06e152 fix: keep corrections to values intake fills in out of data notes
1976beb chore: refresh intake tooling and source label records
```

Website continuation: `64c8e95` semver security fix → `18ee255` Astro update → `4a71d5c` annotation assertions → `1787452` required profiling header.

## 1. Wins

- Source-owned labels and authority explanations keep interpretation in the source transforms, as approved in `brainstorm.md`; all 18 requirements have implementation/test evidence in `verify.md`.
- Correction history and canonical IDs survive resolution. `000021` contains only the 51 expected annotation-status mutations; other correction notes remain visible on the live preview.
- Empty generation was checked against the affected full agency input, then against the restored newer targeted input. The older personnel name in the full snapshot was never applied.
- Release integrity stopped changed build contents from being published. Removing Finder metadata restored the original fingerprint; no guard or fingerprint was rewritten.
- Independent review covered the correction implementation, test adjustment, documentation drift, and header fix. Final live checks exercised real pages and redirects after deployment.

## 2. Misses

- 🟡 The latest targeted Oregon snapshot omitted all agencies with the remaining notes. Its first empty diff was insufficient evidence; full-snapshot coverage had to be established before generating the correction mutations.
- 🟡 The website annotation test assumed active location corrections would remain. The full suite exposed the stale assertion; `4a71d5c` preserves CSV/redaction coverage while asserting the approved absence.
- 🟡 The slow upload and two Finder metadata files prolonged verification. The first resumed upload was correctly rejected by the release guard; subsequent verification preserved the original artifact.
- 🟡 Live Chromium found that enabled Sentry profiling lacked its required response header. Local tests had not exercised the deployed CloudFront policy. `1787452` fixes the configuration; only the preview policy was applied.
- 📌 The proposal and design still described permanent label defaults after `17fe59d` removed them. Two IO READMEs also had obsolete kind counts. `1976beb` aligns the records with implemented behavior.

## 3. Plan deviations

| Plan/task          | Change                                                                                                                                                          | Reason                                                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Original steps 1–9 | Approved sections 9–11 add one license-action design, per-person action counts, and correction-note cleanup.                                                    | Owner decisions are dated in `tasks.md`; this continuation finishes section 11.                                                            |
| 11.2               | Used the existing agency-only transform stage on the retained full Oregon acquisition, then restored the newer targeted input.                                  | The latest input lacked every affected agency; the full input contained older personnel evidence.                                          |
| 11.3               | Fixed stale annotation assertions, updated existing dependency versions, corrected documentation drift, and supplied the configured profiler's required header. | Concrete validation and live-browser findings blocked accurate completion evidence. No new product behavior or data policy was introduced. |

## 4. Skill / workflow compliance

This table describes the current completion cycle; it does not claim unobserved skill invocations in earlier implementation sessions.

| Skill                                        | Used in this cycle                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| `superpowers:brainstorming`                  | ✗ Existing approved brainstorm reviewed; skill not re-invoked.            |
| `superpowers:writing-plans`                  | ✗ Existing approved plan reviewed; skill not re-invoked.                  |
| `superpowers:using-git-worktrees`            | ✓ Continued in the existing task worktrees.                               |
| `superpowers:subagent-driven-development`    | ✓ Independent review and follow-up findings recorded.                     |
| `superpowers:test-driven-development`        | ✗ Skill not re-invoked for the already-implemented correction behavior.   |
| `superpowers:requesting-code-review`         | ✓ Implementation, documentation, tests, and header fix reviewed.          |
| `superpowers:finishing-a-development-branch` | ✓ Validation and PR preparation; merge remains a separate human decision. |

OpenSpec apply/verify, systematic debugging, and verification-before-completion were also used. No shared database reset, direct data-write bypass, production apply, merge, or archive was performed during this completion cycle.

### Deliberately Skipped Skills

- **Brainstorming:** The invocation was skipped because `f06e152` already implemented the owner-approved section 11 behavior. The existing brainstorm and subsequent decisions were read. **How to prevent recurrence:** use a scope-judgment rule that distinguishes resuming verification from choosing new behavior; return to brainstorming if a new data or product decision is required.
- **Writing plans:** Creating a new plan was skipped because `plan.md` and task 11.1–11.3 already specified the continuation, with 11.1 implemented at `f06e152`. **How to prevent recurrence:** use the same scope-judgment rule; retain the approved task list when completing its pending evidence rather than inventing a parallel plan.
- **Test-driven development:** The skill was not re-invoked to replay already-committed `f06e152` implementation. Nine focused tests were rerun; the website assertion change followed an actual failing full-suite result, and the header fix followed a reproduced live-browser error and controlled experiment. **How to prevent recurrence:** require TDD when adding or changing behavior; record the observed failure and unchanged acceptance coverage when repairing verification or missing deployment configuration during completion.

## 5. Surprises

- A targeted source input can generate an empty diff while omitting every record whose annotations need resolution.
- Finder can add `.DS_Store` during an upload even when no build-folder window is visible at inspection time.
- Terraform provider startup failed because the repository's relative temporary directory resolved under the stack directory; an absolute process-local temporary directory allowed validation and the guarded wrapper to run.
- A controlled profiling-header experiment received one unattributed HTTP 429. The diagnostic rerun captured no failed requests, and the actual final live run passed without filtering errors.
- The Chicago screenshot displays December 31, 1899 as its status date. That separate source interpretation question is recorded for review; no guessed correction or new filtering policy was added.

## 6. Promote candidates → long-term learning

These are proposals only. No memory or policy was updated.

- [ ] 🟡 **Check input coverage before treating an empty diff as completion evidence.** → **Promote to skill**
  > **Why:** The latest Oregon input contained none of the 26 affected agencies.
  > **How to apply:** When resolving existing records or notes, compare the selected input's record coverage with the affected set before accepting an empty repeat.
- [ ] 🟡 **Inspect the deployed browser as well as generated HTML.** → **Promote to skill**
  > **Why:** Correct HTML did not expose the missing CloudFront policy required by enabled profiling.
  > **How to apply:** After preview publication, inspect actual response headers and browser errors alongside task-specific content and redirect assertions.
- [ ] 📌 **Keep a failed integrity check tied to its original fingerprint.** → **Promote to one-off**
  > **Why:** Finder metadata caused a real post-build mismatch twice during this upload.
  > **How to apply:** Identify and preserve the unexpected file outside the artifact, then verify the original fingerprint; never re-record it to accept unexplained differences.
