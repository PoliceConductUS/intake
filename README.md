# intake

Deterministic data intake for the Institute for Police Conduct, Inc.

This repository is one link in the Institute for Police Conduct, Inc. data
ingestion pipeline. It accepts versioned `Artifacts` envelopes produced by
upstream source-specific processes, validates them, files them into an intake-owned
archive, preserves raw and transformed artifacts, and loads deterministic derived
state into Supabase/Postgres.

The database schema and migrations live under `supabase/`. `supabase/seed.sql`
is **retired**: a `db reset` no longer loads it (see `supabase/config.toml`). The
database is built from migrations alone, then populated by the config-driven
sources and the replayable data-mutation chain (`intake data update` / ADR 0033).
The `seed.sql` file is kept only as the record of the legacy website data, for
migrating the remaining hand-curated gaps.

The intake envelope contract is modeled after Kubernetes-style resources:

```yaml
apiVersion: policeconduct.org/intake/v1alpha1
kind: Artifacts
metadata:
  namespace: texas-tcole-roster
  name: texas-tcole-roster-2026-05-19
  producedAt: 2026-05-19T12:00:00Z
  producer: texas-tcole-importer
spec:
  artifacts:
    - path: records.Agencies.yaml
      kind: Agencies
      sha256: ...
```

Referenced source artifacts use source-local record keys, not canonical database
IDs:

```yaml
apiVersion: policeconduct.org/intake/v1alpha1
kind: Agencies
metadata:
  namespace: texas-tcole-roster
  name: texas-tcole-roster-2026-05-19:Agencies
spec:
  records:
    source-agency-key:
      spec:
        name: Example Police Department
```

The `Artifacts` envelope can point to local files, S3 objects, or URLs. It must not reference
the intake archive directly; archive layout and storage are owned by this repo.

CLI vocabulary (the data pipeline, ADR 0033/0034):

```bash
intake data acquire   <source-id>            # download/scrape a source's raw inputs
intake data transform <source-id>            # run its transform.ts to produce Artifacts
  # --acquisition command/<run>/<source-id>/output reads an older completed acquisition, to compare its Artifacts
intake data generate  <source-id>            # diff those Artifacts against the DB head → next chain entry
intake data up        [--to <version>]       # apply pending chain entries in order
intake data status                           # applied vs pending chain entries
intake data verify                           # recompute applied-entry checksums; fail on drift
intake data update                           # transform → generate → up for every source, in dependency order (appends deltas)
intake data reset [--no-acquire]              # reset schema and regenerate all source imports, then manual records
intake replay database-mutations <database-mutations-ref>
```

- `data acquire <source-id> --from-local <path...>` stages local files and runs
  the source's acquisition module when it has one. Failed acquisition preserves
  resumable output without promoting it; sources without an acquisition module
  accept the staged files directly.
- Successful transformation records the acquired snapshot and output integrity.
  Generation and internal artifact import reject missing completion records,
  changed inputs or outputs, and a newer failed transform. Inside `data reset`,
  generate does not hash the input or digest the Artifacts again: transform
  hashed the input when it started, and a change to the input during the reset
  is not caught. Regenerate older,
  unrecorded artifacts through `data transform`; file timestamps do not select
  outputs. Standalone manual sources still require no network acquisition.
- MN POST requires complete document analysis matching its preserved PDF, or an
  explicit matching unavailable-document entry in `skipped.yaml`. A downloaded
  but unfinished PDF cannot be excused by a skip entry. Unavailable documents
  omit narrative updates, preserving stored values.
- `data transform` runs a source's `transform.ts`, which returns an `Artifacts`
  manifest, and writes the envelope — resolving intake-owned mappings against the
  live database — but stops before the import.
- `data generate` imports a source's latest transform Artifacts as a dry run
  (diffing against the database at chain head), then appends the resulting
  `DatabaseMutations` delta as the next entry in the replayable chain. It does not
  apply it — `data up` does.
- `replay database-mutations` reads an existing `DatabaseMutations` envelope and
  re-applies the database mutations without reading SourceNameToCanonicalId records or source
  artifacts.

To rebuild the configured database from already acquired files using the current
transforms and resolution rules, run:

```bash
npm run cli -- data reset --no-acquire
```

Reset clears the database first. It does not check acquired files beforehand. It
loads current migrations into the database identified by `DATABASE_URL`, deleting
everything in it, and moves the old mutation chain into the reset command's
output. It then runs transform → generate → apply for each source in dependency
order, once for each completed acquisition, oldest first. Manual locations, location
aliases, state filing periods and licensing authorities load right after the last
source that produces location paths; the complete manual source runs at the end.

An invalid input, an invalid acquisition pointer, or (with `--no-acquire`) an
automatic source with no completed acquisition stops the command when reset reaches
that source. The database is then left partly rebuilt. The command exits nonzero
with an incomplete-rebuild message that names the phase. Fix the cause and run
the reset again. To keep the current data, back up the database before a reset.

Reset preserves acquired files, canonical identity mappings, slug caches, and
durable manual records. Plain `data reset` also acquires each automatic source
before transforming it. `data up` only replays previously generated mutations; it
does not regenerate imports.

The Minnesota disciplinary-order prompt lives in
[`sources/com/site/my/mnitservices/post-license-search/acquire/order-analysis-prompt.txt`](sources/com/site/my/mnitservices/post-license-search/acquire/order-analysis-prompt.txt).
Completed results identify its exact contents with `analyzedWith.promptSha256`.
Editing the prompt invalidates older results automatically. Acquisition reuses
preserved PDFs and extracted text while regenerating stale analysis; transformation
rejects results without the current fingerprint.

Inspect or correct any declared record property using its source identity:

```bash
npm run cli -- cache get <namespace> <kind> <source-id> <property>
npm run cli -- cache set <namespace> <kind> <source-id> <property> <value> --message "Explain why this correction is needed"
npm run cli -- cache set <namespace> <kind> <source-id> <property> <value> --from <existing-value> --message "Explain why this correction is needed"
npm run cli -- cache set <namespace> <kind> <source-id> <property> <value> --force --message "Explain why this correction is needed"
npm run cli -- cache unset <namespace> <kind> <source-id> <property> --from <existing-value> --message "Explain why this correction is needed"
```

All cache changes must go through the intake CLI, including correction messages and other metadata. Do not edit cache files directly or bypass the CLI by calling internal writers from ad hoc scripts. Add a missing CLI capability before using it.

Both `cache set` and `cache unset` require `--message`: a nonblank explanation of at least 10 characters after trimming whitespace. The message is stored with the correction and published with its annotation.

Use `cache set` for manual cache corrections. String fields receive literal text:
`set ... null` supplies the string `"null"`, never a clearing instruction. Use
`cache unset` to explicitly clear a nullable field. An unset correction stores
`operation: unset` without a value and follows the same `--from` and `--force`
rules as set. Source checkouts do not seed the
cache; cleared values are resolved again or supplied explicitly through the CLI.

`set` refuses an existing value and displays it unless `--force` is supplied.
There is one active manual rule per namespace/kind/source-ID/property:

- With `--from X`, replace input X with the supplied value; other inputs are unchanged.
- Without `--from` (or with `--from null`), fill only absent/null input. Empty strings require `--from ''`.
- The forms replace the same rule with `--force`; they do not coexist or chain.
- A matching rule supplies the property directly before dependent resolution. If it does not match, normal source/resolver/cache behavior continues. Archived rules are never evaluated.

Corrections live in `$INTAKE_WORKSPACE/state/intake/namespaces/<namespace>/PropertyCorrection/`,
written through canonical IO with command ID, timestamp, and previous entries. They
can be set before a canonical mapping exists. All declared properties are eligible;
normal type, canonical identity, slug ownership, and mutation constraints still apply.
The acquired files remain unchanged. Existing canonical `ResolvedProperty` caches
remain available; replacing an old manual cache entry archives that override.

All input corrections apply during `data generate`, before property resolution.
Census records use geography type plus GEOID as source keys, for example
`state:GEOID:27`, `administrative_area:GEOID:27053`, `place:GEOID:2743000`,
`county_subdivision:GEOID:2706300604`, and `consolidated_city:GEOID:<GEOID>`.
Paths and alternate-county aliases are derived from corrected names during generation.
For example:

```bash
npm run cli -- cache set gov/census/www2/gazetteer LocationPath place:GEOID:2416620 display_name 'Chevy Chase town' --from 'Chevy Chase' --message "Explain why this correction is needed"
npm run cli -- data generate gov/census/www2/gazetteer
```

Each Census GEOID keeps its own boundary. Unresolved path collisions fail with both
source identities; they never merge records or select a name by processing order.
Neither cache edits nor generation modify already-applied database rows.

Exclude an invalid source record with a reason written for the public:

```bash
npm run cli -- data exclude <source> <kind> <source-id> --reason "<what was left out and why, in plain words>"
npm run cli -- data transform <source>
npm run cli -- data generate <source>
```

When a licensing authority names the source, the reason is published verbatim
on that authority's page, as `Explicitly excluded <Kind>: <reason>`. Otherwise
it is only in the transform's log. Write it for a reader: say what was left out
and why, in plain words, with no internal shorthand.

This appends to `$INTAKE_WORKSPACE/state/<source>/excluded.yaml`. Exclusions
belong to the selected workspace and are shared across checkouts using it.
Operator correction lists and audits belong under `$INTAKE_WORKSPACE/audits/`;
manual records remain in the manual source’s workspace state. Use the singular record kind
(for example, `Agency`) and the source's own ID. Existing exclusions require
`--replace` to update; replacement fails if that exact kind and source ID is not
already excluded. The next transform removes the excluded record and
records that reference it, such as agency assignments, while retaining independent
personnel. Acquired inputs and previous artifacts remain unchanged. Exclusions
do not delete records already in the database.

For an exclusion that applies only to the source values causing the problem, add
`--when` with a nonempty JSON object of source spec fields and their exact values:

```bash
npm run cli -- data exclude <source> Personnel <source-id> --reason "This officer's first name in the roster is the number 9, so the record is left out until the roster is corrected." --when '{"first_name":"9"}' --replace
```

Every condition must match, including its type; a missing field differs from
`null`. When a source value changes, the record and its relationships proceed
through normal validation. Without `--when`, an exclusion is unconditional.
Conditions remain workspace metadata and are not published as exclusion evidence.

Core invariants:

- Persisted data enters the database only through canonical envelopes and
  recorded mutations, including manual, source-produced, and root-intake records.
- `data generate` calculates changes; `data up` only applies recorded mutations.
  Repeating `up` with the same applied chain changes nothing. With no pending
  entries, it makes no data changes and never recalculates annotations or IDs.
- Every record retains its native canonical ID across runs, content changes,
  and lifecycle changes, including resolution, retirement, and reactivation.
  This applies to every record type and producer; annotations follow the same
  rule. Imported canonical IDs are backed by the durable source-name mapping.
- Raw source artifacts are preserved unchanged.
- Post-transformation artifacts are preserved.
- Archive snapshots are write/append-only.
- Source `Artifacts` are not aware of canonical database IDs.
- Records carry stable source identity: source namespace plus source-provided
  record name or producer-derived source-local name.
- Intake maps source identity to canonical cuid2 IDs. New mappings are assigned
  by intake before database writes and persisted for reset/replay.
- The database must never generate IDs for durable records.
- Intake can completely reconstruct derived state from accepted archived
  artifacts and the source-name mapping ledger.

See `docs/adr/` for the durable architecture decisions behind this scope.

Source module authors should follow the
[Source Producer Guide](docs/source-producer-guide.md) for the current data
commands, source interfaces, workspace ownership, stable identity, shared IO,
and resolved-officer requirement for civil-case imports.

To add a community missing from Census, see [Manual Locations](docs/manual-locations.md).

## Candidate Upstream Producers

The first upstream producer to explore is Tempe's Police Transparency
arrest dataset:

- [Police Transparency - Arrests - All Data (related tables / normalized)](https://data.tempe.gov/maps/tempegov::police-transparency-arrests-all-data-related-tables-normalized/about)

That producer should be a separate source-specific CLI/tool that creates
`Artifacts` envelopes and typed artifact envelopes for this repo to validate and file. The
producer should preserve the original source data and be able to regenerate its
artifacts from source inputs.

Upstream producers should pass through source-provided stable IDs when present.
When a source does not provide stable IDs, the producer should derive stable
source-local names. Intake can export feedback artifacts, such as source-name to
canonical-ID mappings, rejected record reasons, slugs, and duplicate decisions,
so later producer runs can be more consistent without making producer-local
caches the source of truth.

Audit the Audit is also a desirable source of related links and references. It
is useful for experimenting with artifacts that add related links to officers and
agencies, including cases where the referenced officer or agency is not already
present in the database. If the artifacts contain enough evidence to establish
that the related entity is valid, intake should be able to create that related
entity as part of filing the artifacts.

## New Developer Quickstart

From a fresh clone on macOS or Linux:

```bash
./scripts/bootstrap-dev.sh
```

The bootstrap script installs or verifies the local development toolchain as far
as it can from the terminal:

- Homebrew, when it is missing and the platform supports the official installer
- Git
- Homebrew dependencies from `Brewfile`
- mise
- mise trust for this repo's `mise.toml`
- mise-managed tools from `mise.toml`, including Node.js, GitHub CLI, uv, and
  the PDF programs `data generate` runs (`pdfinfo`, `pdftotext` and `pdftoppm`
  from poppler, and `tesseract` with its English data)
- project npm dependencies, including local OpenSpec and Supabase CLI packages
- Docker / Docker Desktop installation when possible
- OpenSpec validation
- Supabase CLI availability
- Codex App or Codex CLI presence
- Superpowers agent setup guidance for Codex App

The script checks everything first, then prints a summary of what is already
available, what is missing and installable, and what needs manual follow-up. If
anything installable is missing, it also prints the actual install commands it
will run before asking once for approval. Answer `y` to install or `q` to quit.
For non-interactive setup, run:

```bash
./scripts/bootstrap-dev.sh --yes
```

Docker still needs a running daemon. On macOS, start Docker Desktop after the
script installs it, then run:

```bash
npm run doctor
```

`npm run doctor` runs the same checks without intentionally installing missing
tools. It also verifies environment readiness that cannot be completed by
installing packages alone, including GitHub CLI authentication. If it reports
that `mise.toml` is not trusted, run the printed `mise trust` command and then
rerun `npm run doctor`. If it reports that GitHub CLI is not authenticated, run:

```bash
mise exec -- gh auth login
npm run doctor
```

## Contents

- `supabase/config.toml` - Supabase local development configuration
- `supabase/migrations/` - database migrations
- `supabase/seed.sql` - retired legacy seed data. It is ignored by git, is not
  loaded by `db reset`, and is kept only as the record of the legacy website
  data.
- `openspec/` - OpenSpec project configuration using the `superpowers-bridge` schema
- `docs/adr/` - durable architecture decisions
- `mise.toml` - mise-managed tool versions and shared environment variables
- `Brewfile` - Homebrew-managed system bootstrap dependencies
- `scripts/bootstrap-dev.sh` - macOS/Linux development environment bootstrap

Local Supabase state such as `supabase/.temp/` and `supabase/.branches/` is intentionally ignored and was not copied.

## Commands

Run this to see every available npm script:

```bash
npm run
```

```bash
npm run setup
npm run doctor
npm run setup -- --yes
npm run format
npm run format:sql
npm run lint
npm run lint:sql
npm run test
npm run validate
npm run openspec:status
npm run openspec:validate
npm run supabase:start
npm run supabase:reset
npm run supabase:stop
```

The OpenSpec and Supabase CLI commands are installed as local npm dev
dependencies. Use the npm scripts above instead of relying on globally installed
CLIs.

`npm run validate` is the aggregate check for this repo. It runs formatting
checks, shell linting, typechecking, Vitest, build, and OpenSpec validation.
`npm test` runs the Vitest test suite.

`mise` owns pinned tool versions and shared environment, including Node.js,
GitHub CLI, uv, poppler, tesseract, SQLFluff cache locations, and Supabase telemetry defaults. npm
remains the primary workflow surface for this repo. `scripts/bootstrap-dev.sh`
still exists because mise does not replace first-run workstation setup: it checks
and installs Homebrew-managed system tools, trusts this repo's `mise.toml`,
installs mise-managed tools, installs npm dependencies, verifies GitHub CLI
authentication, checks Docker readiness, verifies local OpenSpec/Supabase CLI
packages, and prints any manual follow-up needed before development starts.

Machine settings go in the git-ignored `.env` at the repo root; copy
`.env.example`. The workspace folder, `INTAKE_WORKSPACE`, is set only there:
`mise.toml` does not set it and nothing supplies a default, so a command stops
with `INTAKE_WORKSPACE is required` when it is not set. Each branch folder needs
its own `.env`. A value already set in the environment wins for that command:

```bash
INTAKE_WORKSPACE=/absolute/path npm run cli -- data transform gov/texas/tcole
```

SQL formatting uses SQLFluff through `uvx`, so the repo does not need a checked
in Python virtual environment. SQLFluff is Python-based, but `uvx` handles the
tool environment and can use uv-managed Python when needed. `format:sql` and
`lint:sql` target every SQL file SQLFluff finds in the repo. SQL lint is available as a separate job because the current
checked-in SQL has existing style debt; add it to `validate` after the SQL
baseline is cleaned.

## OpenSpec, Superpowers, and the Bridge

This repo uses Codex App, OpenSpec, Superpowers, and the
`superpowers-bridge` schema together:

- **Codex App** is the AI coding assistant. You talk to it in a thread, and it
  can read files, edit files, and run commands in this repo.
- **OpenSpec** is the place where intended behavior is written down before code
  changes. It keeps decisions out of fragile chat history.
- **Superpowers** is a set of agent workflows Codex can use for brainstorming,
  planning, test-driven work, debugging, review, worktrees, and verification.
- **The bridge** tells OpenSpec and Superpowers how to work together in this
  repo so design, plan, verification, and retrospective artifacts stay under the
  OpenSpec change directory.

- OpenSpec config: `openspec/config.yaml`
- Bridge schema: `openspec/schemas/superpowers-bridge/`
- Agent rules: `AGENTS.md`

OpenSpec references:

- [OpenSpec project](https://github.com/Fission-AI/OpenSpec)
- [OPSX workflow docs](https://github.com/Fission-AI/OpenSpec/blob/main/docs/opsx.md)
- [OpenSpec command docs](https://github.com/Fission-AI/OpenSpec/blob/main/docs/commands.md)
- [OpenSpec workflow docs](https://github.com/Fission-AI/OpenSpec/blob/main/docs/workflows.md)
- [Supported tools](https://github.com/Fission-AI/OpenSpec/blob/main/docs/supported-tools.md)

For behavior changes, write OpenSpec change artifacts before implementation. The
bridge keeps Superpowers brainstorming and planning output in the OpenSpec change
directory instead of creating duplicate `docs/superpowers/` artifacts.

Superpowers is available through the coding agent, not this npm package. In
Codex App, confirm the active session has the Superpowers skills listed in the
tool/skill context before doing behavior-changing work. If those skills are not
available, stop and use a Codex session or configuration where Superpowers is
enabled.

## Change Workflow

Use the shared Institute for Police Conduct engineering standards for the
general Codex/OpenSpec/Superpowers workflow:

- [AI-assisted development](../../engineering-standards/main/docs/ai-assisted-development.md)
- [Engineering principles](../../engineering-standards/main/docs/engineering-principles.md)
- [Contribution and review](../../engineering-standards/main/docs/contribution-and-review.md)
- [Project setup standard](../../engineering-standards/main/docs/project-setup-standard.md)

Repo-specific setup and verification:

```bash
npm run doctor
npm run openspec:validate
npx openspec schemas
npx openspec status
```

Expected state:

- `npm run doctor` reports Codex App or Codex CLI as available, verifies the
  mise-managed tools, and fails loudly if GitHub CLI still needs
  `mise exec -- gh auth login`.
- `npx openspec schemas` includes `superpowers-bridge (project)`.
- `/opsx` commands and Superpowers skills are available in the active Codex
  session.

OpenSpec details for this repo:

- Config: `openspec/config.yaml`
- Bridge schema: `openspec/schemas/superpowers-bridge/`
- Change directories: `openspec/changes/<change-name>/`

Use OpenSpec for behavior, data-shape, validation, workflow, and downstream
contract changes. Direct PR-sized edits are acceptable for documentation-only
updates, formatting, tooling tweaks, and refactors that preserve specified
behavior.

Each task gets its own branch and its own worktree folder beside the main
checkout, named exactly after the branch. `AGENTS.md` has the folder layout and
the branch stacking rules.

```bash
git worktree add ~/dev/<owner>/<repo>/<branch-name> -b <branch-name> <current-leaf-branch>
```

Run `npm run supabase:reset` when migrations or database constraints changed.
Docker must be running first.

Commit messages must use Conventional Commits. See
`docs/adr/0007-use-conventional-commits.md`.

## Seed Data Rules

`supabase/seed.sql` is retired and is not a way to load data. Supply data
through an intake source or the data-mutation chain. `AGENTS.md` states the
rules that apply to any edit of the file while it exists as the legacy record.
