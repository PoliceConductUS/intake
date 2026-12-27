# ADR 0044: The Source Module Contract

## Status

Proposed (2026-11-30). Records the contract the code already uses (path-derived
namespaces, `intake.source.ts`), which no ADR described, and adds the limits
that keep a source from breaking project rules. Supersedes the file contract in
ADR 0036 and the producer form in ADR 0005. Restates and widens the import rule
of ADR 0003. Replaces `docs/proposal-source-module-imports.md`.

## Context

A source is a folder under `sources/` holding `intake.source.ts`, which exports
`source satisfies IntakeSource` (`src/cli/intake-source.ts`,
`src/cli/source-discovery.ts`). The folder path is the namespace, for example
`gov/texas/tcole`. Nothing else about a source is written down, and
`test/architecture.test.ts` checks `sources/` only for the word `accounting`
and the `INTAKE_WORKSPACE` read. So each source decides for itself, and the same
mistakes repeat:

- 8 sources make their own HTTP calls, some with their own retry or call log.
  Only CourtListener's acquire makes every call through the service clients
  (ADR 0039). PSV's model calls also use `claudeCode`; its article fetches do
  not.
- 11 sources read the environment through `env`, which holds the whole process
  environment. One transform reads it: submissions reads
  `SUBMISSIONS_BUCKET_DIR` and takes its input from there in place of `paths`.
- 4 transforms write files into `state` (ADR 0042). 4 sources keep caches of
  their own: YouTube, Census, MN POST and landing-page search.
- 4 sources compute `slug`, which the root resolver already owns.
- Data files are checked in: PSV `reviewed.json`, `review-notes.json` and an
  xlsx; MN POST about 3 MB of xlsx, a prompt and a filter list.
- 57 files in `sources/` import from `src/cli`; 20 of them import modules other
  than the contract types.
- `emit(kind, key, spec: unknown)` accepts any shape; a wrong shape fails only at
  run time.
- CourtListener and Clearinghouse each carry their own civil-case transform,
  with the same text, name, slug and year-window helpers.

## Decision

**1. Location and namespace.** A source is `sources/<reversed domain>/<path>/`
with `intake.source.ts`. The folder path is the namespace. A source gets its
namespace from `moduleSourceNamespace(import.meta.url)` and never writes it as a
string.

**2. Phases.** `intake.source.ts` declares a `description`, `produces` (the
kinds it emits), and any of `acquire`, `transform`, `request` and `portalForm`.
`standalone` stays as it is. There is no `daily` phase: a scheduled source runs
`data acquire` and `data transform` like any other (ADR 0046).

**3. Settings, not environment.** A source declares its settings as a Zod
schema in `intake.source.ts`. The CLI reads them once, validates them, records
them in the command's `Command` envelope, and passes them typed. No source reads
`env` or `process.env`. Secrets reach a source only inside its service clients
(Parameter Store). A transform does not read the clock: time comes from
`validationDate`.

**4. Acquire.** Acquire gets `sourceDir`, `settings`, `clients` and the acquire
data context. Every network call, model call and download goes through a service
client, so it is cached and its failure is recorded (ADR 0039). A source never
imports `fetch`, `node:http`, `node:https`, `undici` or `playwright`. Acquire
writes only under `sourceDir`.

**5. Transform.** Transform gets read-only `paths` to acquired files,
`settings`, `validationDate`, the transform data context (`resolvePersonnel`,
`resolveAgency`), and three calls:

- `emit(kind, key, spec)`, typed by kind, so a wrong spec does not compile;
- `report(finding)`, for a row that cannot be built (ADR 0042);
- `skip(reason)`, for a row the source is not about (ADR 0042).

It writes no files, mints no IDs (ADR 0043), sets no `slug`, and keeps no cache.
`emit` for a kind that names an officer takes the agency personnel reference
that only `resolvePersonnel` returns (ADR 0041). The data context is always
present; `data transform` fails once when the database is not configured.
Transform gets no service clients. The data context can ask AI who a text names
(ADR 0041); the source does not see that.

The `data transform` command, not the source, writes two files into the
source's state folder from what the data context's `linkArrestOfficers`
returned (OpenSpec change `link-arrests-by-badge`, decisions 5 and 8):
`arrest-officer-tcole-ids.csv`, one row for each officer of each booking with
the TCOLE ID it was linked with and how it was filled, and
`arrest-badge-report.json`, the badges, the entries with no TCOLE ID and the
cases that wait for the agency. The source's transform still writes no file.

**6. Imports.** A source imports only `src/shared`, the contract modules
(`intake-source`, `transform/source-transform`, `source-namespace`),
`sources/lib`, and packages. Never other `src/cli/**` modules or
`src/shared/io/generated/**`.

**7. Files.** A source folder holds `.ts` files and a `README.md`. No data
files. Raw input placed by hand goes in with `data acquire --from-local`;
corrections go through `cache set`.

**8. Shared code.** Logic that two sources need lives once, in `sources/lib`
(source logic, such as a civil-case transform or a year window) or
`src/shared` (text, dates, URLs). A source does not copy it.

**9. Enforcement.** `test/architecture.test.ts` checks rules 1 and 3–7 over
`sources/**`. A new command, `intake sources new <namespace>`, creates a source
that passes them: `intake.source.ts`, `acquire.ts`, `transform.ts`,
`README.md`, and a test under `test/sources/<namespace>/`.
`docs/source-producer-guide.md` is rewritten to this ADR, with a link from each
rule to the test that enforces it.

## Consequences

- Existing sources break these rules. The new architecture tests start with a
  list of the files that break each rule today. The list may only get shorter,
  and each entry is removed by the change that fixes that file. The owner
  approves this list, because `AGENTS.md` forbids weakening a check.
- `TransformDeps` gains `settings`, `report` and `skip` and loses `env` and
  `state`; `SourceManifest` loses `accounting`; `AcquireDeps` gains `settings`
  and loses `env`; `IntakeSource` gains `settings` and loses `daily`. Each is
  part of an OpenSpec change to the source contract.
- The open change `cache-call-results-and-files` moves every call of the
  CourtListener source onto service clients and the cache under rule 4; every
  other source keeps fetching as it does today, and PSV's model calls keep
  using `claudeCode`.
- The namespace-literal test is fixed to match every discovered namespace, not
  only the top-level folders, and to scan `sources/` as well as `src/`.

## Alternatives Considered

- **Write the rules in the guide only.** Rejected: the guide already exists and
  the rules were still broken. Rules that a test or a type can check are
  checked.
- **Sources as external programs (`docs/proposal-source-module-imports.md`).**
  Superseded by in-repo modules; that document is obsolete.
