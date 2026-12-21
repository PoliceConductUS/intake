# ADR 0042: Every Source Row Is Accounted For, and Failures Are Loud

## Status

Proposed (2026-11-30). Records rules that were in `AGENTS.md`, owner's notes
and the open OpenSpec change `report-every-left-out-source-record`, but in no
ADR.

## Context

These records are evidence about real officers. A row that disappears without
a trace is a missing record that nobody knows about.

What exists today:

- A transform returns row accounting for each input in its `SourceManifest`:
  `read`, `emitted`, `reported`, and `notSelected` counts by reason. The command
  fails when they do not add up (`src/cli/transform/accounting.ts`). The source
  writes the numbers itself, and nothing compares them with the records it
  emitted or the findings it reported.
- A record can carry findings in `metadata.defects`, which become annotations
  (ADR 0040). A row that cannot be built is reported on the state's
  `LicensingAuthorities` record (`sources/lib/state-authority-findings.ts`).
- `data exclude` leaves out a named record with a reason
  (`src/cli/transform/exclude-records.ts`).

What breaks the rule today:

- MN POST acquire swallows errors: `.catch(() => {})` and `.catch(() => null)`
  in `acquire/agency-csv.ts`, `.catch(() => false)` in `document-fetch.ts`.
- Clearinghouse falls back when a case has no docket number: its ID becomes
  `<court token>:slugify(title)` and its `cause_number` that ID. An unmapped
  court name falls back to its slug (`sources/lib/civil-case-id.ts`).
- Clearinghouse matches officers by the case's `filing_year` when its filing
  date cannot be read (`recordDate` in `net/clearinghouse/api/transform.ts`).
- `mutation-plan.ts` falls back to input order on a self-reference cycle.
- Four transforms write files of their own into `state`: submissions
  (`review-report.json`, the held and rejected reports), Irving arrests
  (`arrest-report.json`, counts), PSV (`mapping-report.json`) and Census
  (`local-jurisdictions-<year>.json`).

## Decision

**1. Every row has exactly one outcome.** Each row a source reads is one of:

- **emitted:** it became a record;
- **reported:** it could not be built, and a finding says why;
- **not selected:** the source is not about it (for example, a civilian
  employee on a roster). This never holds a row that failed.

**2. `data transform` counts, not the source.** The source names each input it
reads and calls `emit`, `report` or `skip(reason)` for each row. `data
transform` counts those calls and fails when a row read has no outcome. A source
no longer writes the numbers.

**3. An optional field that fails is an annotation, not a skip.** The record is
emitted with a finding on that field. Only a record that cannot be built is
reported, and its finding goes on the licensing authority of the state the
row came from.

**4. Fail loudly.** A failed call, read or write stops the command with an
error that names what failed. No `catch` that continues, no partial acquire
that reports success, no retry that ends in silence.

**5. No fallbacks.** When a value is missing or a contract is not met, intake
fails or reports the row. It never substitutes another value, an older format,
or a guess.

**6. One record of a left-out row.** A left-out row is recorded only as a
finding or a `notSelected` reason. A transform writes no report files.

## Consequences

- `TransformDeps` gains `report` and `skip`; `SourceManifest` loses
  `accounting` (ADR 0044). `report-every-left-out-source-record` is rewritten to
  this ADR.
- The swallowed errors, fallbacks and report files listed above are fixed, each
  in the change for that source.
- An architecture test bans `catch` blocks in `sources/**` that do not rethrow
  (ADR 0044).
- Which findings become public annotations, and their wording, is decided by
  the annotation ADR that follows ADR 0038.

## Alternatives Considered

- **Keep self-reported numbers.** Rejected: a source can make them add up while
  dropping rows, and nothing would notice.
- **Store left-out rows at agency level.** Rejected by ADR 0041.
