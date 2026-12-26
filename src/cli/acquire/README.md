# acquire

## Overview

The acquire step of a source: it runs the source's `acquire` function, or
copies local files, into a new command's `<source>/output/` directory for a
later `data transform`.

This directory exports `registerAcquireCommand` instead of
`registerCliCommand`, so it is not a top-level command. `src/cli/data/index.ts`
adds it to the `data` group as `data acquire [glob]` with
`--from-local <path...>`. The glob defaults to `*`.

`acquire-data-context.ts` gives a source read-only access to agencies, the
names of the other agencies in a state, and a search over imported records.
`agencies`, and `search` on `Agency` and `AgencyPersonnel`, return the calling namespace's own source IDs, not
canonical IDs. `search` on `LocationPath` returns the row's `path`, and on
`Review` and `CivilCase` it returns the database `id`. `agencies` returns
100 agencies per page unless `limit` is given, and `search` returns at most
20 rows.

## Interface

- `index.ts:registerAcquireCommand` - `(program, dependencies)`; registers
  `acquire [glob]` with `--from-local <path...>`.
- `index.ts:acquireSource` - `(sourceId, deps)` returns a `CommandResult`.
  It does not throw: a failure to load the source's `acquire` and any later
  error are returned as `{ exitCode: 1, stderr }`. The source's `acquire` is
  passed `clients`, built by `buildServiceClients` for the source's namespace
  and this command. When a service went down during the acquire and calls were
  skipped, the result is exit code 1, `stderr` names the service, the time it
  went down, the calls skipped and the time to try again, and the acquire is
  not recorded as completed.
- `acquire-data-context.ts:createAcquireDataContext` -
  `(client, ledger, namespace)` returns an `AcquireDataContext` with
  `agencies(query)`, `agencyNamesInState(state, agencyId)` and
  `search(kind, query)`.
- `acquire-data-context.ts:createAcquireDataContext` - `agencyNamesInState`
  returns the name and alternate names of every agency in `state` other than
  `agencyId`, with no IDs. It throws
  `Agency source id <agencyId> in <namespace> has no canonical id in the ledger.`
  for an agency ID the ledger does not map. A state's agencies are read once,
  and again after a failed read.
- `acquire-data-context.ts:createAcquireDataContext` - `agencies` returns only
  the agencies in `public.selected_agency(selectedOn)`, where `selectedOn` is a
  `YYYY-MM-DD` date, ordered by officer count then ID, both descending.
- `acquire-from-local.ts:acquireFromLocal` - `(sourceId, paths, deps)`.
- `acquire-from-local.ts:resolveLocalInputs` - `(paths, cwd, logger)` returns the
  files to copy, each as `{ source, destinationRelative }`.
- `acquire-from-local.ts:AcquireFromLocalDeps` - dependency type.
- `acquisition-completion.ts:recordCompletedAcquisition` - `(output)`.
- `acquisition-completion.ts:hasCompletedAcquisition` - `(output)` returns a
  boolean.

## Invariants

- `index.ts:registerAcquireCommand`:
  - The glob is matched against sources that have `acquire`. With
    `--from-local` it is matched against sources that have `acquire` or
    `transform`.
  - Exit code 1 when no source matches the glob, and when `--from-local` is
    given and the glob matches more than one source.
  - It stops at the first source whose `acquireSource` result is non-zero and
    appends `intake data acquire failed on source <id>` to stderr.
  - Any thrown error, including a blank workspace, becomes exit code 1 with
    the message on stderr.
  - Without `DATABASE_URL`, a call to `data.agencies` throws
    `DATABASE_URL is required for acquire data access (agencies).`, a call to
    `data.agencyNamesInState` throws
    `DATABASE_URL is required for acquire data access (agencyNamesInState).`,
    and `data.search` is `undefined`.
- `index.ts:acquireSource` - writes `latest` to the acquire command pointer
  and records completion only after the source's `acquire` returns.
- `acquire-from-local.ts:resolveLocalInputs` - throws on a path that does not
  exist, a glob that matches nothing, no input files, two inputs with the
  same destination name, and an argument, a folder entry or a glob match that
  is neither a file nor a folder. A `stat` error other than a missing path
  stops it with that error. Inside a directory it leaves out every entry whose
  name starts with `.` and logs `--from-local: left out dotfile <path>` for
  each one through the `logger` argument. `acquireFromLocal` calls it after
  it opens the command log, so those lines are progress lines in the log and
  an input that does not resolve is the log's last record.
- `acquire-data-context.ts:createAcquireDataContext` - `search` throws for a
  kind other than `LocationPath`, `Agency`, `AgencyPersonnel`, `Review` and
  `CivilCase`.
- `acquire-data-context.ts:createAcquireDataContext` - `agencies` throws
  `Cannot read the cursor "<cursor>": it is not an officer count and an agency id.`
  for a `cursor` that does not decode to `<officer count>:<agency id>`, or
  whose officer count is above 2,147,483,647, the largest Postgres `int4`.
  The cursor's agency id is the agency's source ID in the calling namespace,
  never its canonical ID (owner, 2026-12-22); `agencies` reads the canonical
  ID with `ledger.read`, writing no ledger record, and throws
  `The cursor names the agency source ID "<id>", which has no agency in <namespace>.`
  for a source ID the namespace has no agency for.
- `acquisition-completion.ts:recordCompletedAcquisition` - writes with flag
  `wx`, so it fails when the receipt already exists.
- `acquisition-completion.ts:hasCompletedAcquisition` - returns `false` when
  the receipt is missing and rethrows any error other than `ENOENT`.

## Side Effects

- `index.ts:registerAcquireCommand` - wraps `process.env` with
  `withParameterStoreSecrets`; reads the workspace through `intakeWorkspace`
  (`INTAKE_WORKSPACE`); reads and imports the
  sources under `<cwd>/sources`; connects to the database when `DATABASE_URL`
  is set; passes `process.stderr` to each command log as its terminal.
- `index.ts:acquireSource` - builds the command's service clients, which
  read and write the source's `CallResult` and `BinaryFile` envelopes when
  the source calls them; creates a command directory and opens its command
  log (`logging.ts:createCommandLog`), which the source and the service
  clients log through, records a caught error as the log's last record and
  closes the log when the acquire ends; copies the
  `resume` directory into the new output when that directory exists; reads
  and writes the `acquire` command pointer in the source's state directory;
  runs the source's `acquire` function; calls `recordCompletedAcquisition`.
- `acquire-from-local.ts:acquireFromLocal` - creates a command directory and
  opens its command log; resolves the `--from-local` inputs; copies the local files into the command's
  `<source-id>/output/`; reads and writes the `acquire` command pointer; runs
  the source's `acquire` function when the source has one, and throws when it
  skipped calls because a service went down; calls `recordCompletedAcquisition`; logs
  one `staged` line; records a caught error as the log's last record and
  closes the log.
- `acquire-data-context.ts:createAcquireDataContext` - `select` on `agency`,
  `agency_alternate_name`, `location_path`, `agency_personnel`, `personnel`,
  `reviews` and `civil_cases`, and `select` from
  `public.selected_agency(<date>)`; `ledger.read` reads the ledger, and
  `ledger.sourceIdFor` may write a ledger record.
- `acquisition-completion.ts:recordCompletedAcquisition` - writes the empty
  file `acquire-complete` beside the output directory.

## Verification

- Run: `npx vitest run test/cli/acquire`
