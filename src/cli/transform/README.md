# transform

## Overview

The transform step of a source: it runs the source's `transform` function on
the acquired input and writes the result as an `Artifacts` envelope in a new
command directory. It stops before the import.

This directory registers no CLI command. `src/cli/data` calls it for
`data transform`. `source-transform.ts` defines the types a source's
`transform` and `acquire` functions receive. The other files load a source
module, apply the source's excluded records, stream `LocationPathGeometries`
records to disk, order sources by the kinds they produce, and give a
transform access to personnel and agencies in the database.

## Interface

- `index.ts:transformSource` - `(sourceId, paths, options, deps)` returns
  `{ artifactsPath }` or `{ error }`. An error thrown by
  `assertValidSourceId` or `deps.beginCompletion()` rejects the promise
  instead; both run before the `try`.
- `index.ts:buildTransformSourceDeps` - `(sourceId, paths, env, options)`
  returns the `TransformSourceDeps` for `transformSource`. `sourcesRoot` is
  `<process.cwd()>/sources`.
- `index.ts:sourceInputDir` - `(workspace, sourceId, acquisition?)` returns
  the directory of the named acquisition, or of the latest one when none is
  named.
- `index.ts:sourceInputPaths` - `(inputDir, logger)` returns the sorted input
  files at every depth. An entry whose name starts with `.` is left out, and
  `logger.info` gets `<inputDir>: left out dotfile <path>` for it, once for a
  dot-folder. It throws
  `Unsupported source input entry: <path>` on an entry that is neither a file
  nor a directory, and throws the `readdir` error when a directory is missing
  or cannot be read.
- `source-transform.ts:SourceTransform` - `(deps: TransformDeps)` returns a
  `SourceManifest`.
- `source-transform.ts:SourceAcquire` - `(deps: AcquireDeps)`. `AcquireDeps`
  has `sourceDir`, `previousSourceDirs` (the inputs of the earlier
  acquisitions, read-only), `state`, `env`, `data`, `logger` and `clients`,
  the `ServiceClients` of the acquire command.
- `source-transform.ts:TransformDeps`, `source-transform.ts:AcquireDeps`,
  `source-transform.ts:TransformDataContext`,
  `source-transform.ts:AcquireDataContext`,
  `source-transform.ts:SourceManifest` - the types passed to and returned by
  a source.
- `source-transform.ts:EmittedRecords`, `PersonnelQuery`, `PersonnelResult`,
  `ResolvedAgency`, `AcquireAgencyRecord`,
  `AcquireAgencyNames`, `AcquireAgencyPage`, `AcquireSearchResult` - the types
  those types are built from.
- `source-transform.ts:buildArtifactsEnvelope` -
  `(sourceId, digest, manifest, refItems?)` returns an `ArtifactsEnvelope`
  named `<sourceId>-<digest>`.
- `source-transform.ts:recordOrigin` - `(spec)` returns
  `{ namespace, name }` or `undefined`.
- `load-source-module.ts:loadSourceModule`,
  `load-source-module.ts:loadSourceAcquire`,
  `load-source-module.ts:findSourceAcquire`,
  `load-source-module.ts:loadSourceProduces`,
  `load-source-module.ts:loadSourceStandalone` - `(sourceId, sourcesRoot)`;
  read one part of a source module.
- `load-source-module.ts:assertValidSourceId` - re-exported from
  `src/shared/source-namespace.ts`.
- `emit-sink.ts:createEmitSink` - `(workspaceDir, namespace)` returns an
  `EmitSink` with `emit`, `records` and `flush`.
  - `records()` yields `{ kind, key, spec }` for each emitted record.
  - `flush(keep?)` returns `EmitRefItem[]`: one ref to the
    `LocationPathGeometries` file, or `[]` when no record is kept. A second
    `flush` returns the first result.
- `emit-sink.ts:EmitSink`, `emit-sink.ts:EmitRefItem` - the sink type and
  `{ ref: { path, kind, sha256 } }`.
- `exclude-records.ts:selectActiveExcludedRecords`,
  `exclude-records.ts:cascadeExcludedRecord`,
  `exclude-records.ts:excludeManifestRecords`,
  `exclude-records.ts:filterManifestRecords` - apply excluded records to a
  manifest, including the records that refer to them.
- `exclusion-annotations.ts:attachExclusionEvidence` -
  `(manifest, excluded, namespace)` returns the manifest with
  `source_exclusions` replaced by `{ <namespace>: <the exclusions it owns> }`
  on every licensing authority that is mapped to the namespace or already has
  exclusions for it. Entries for other namespaces are removed.
- `accounting.ts:InputAccounting` - type; one input's `read`, `emitted`,
  `reported` and `notSelected` counts (ADR 0042).
- `accounting.ts:accountingTotals` - `(sourceId, accounting)` returns the log
  text of a source's row accounting; it throws when the accounting is not a
  list, an entry names no input, two entries name one input, an entry has no
  `notSelected` object or a blank reason in it, a count is not a whole number
  of 0 or more, or an entry's `emitted`, `reported` and `notSelected` do not add up to its
  `read`.
- `personnel-resolver.ts:TransformDataContextDeps` - type; the argument of
  `createTransformDataContext`.
- `personnel-resolver.ts:SavedMatchCache` - type; the part of the call cache
  that holds saved matches (`readCallResult`, `appendOutcome`).
- `personnel-resolver.ts:createTransformDataContext` -
  `({ client, ledger, namespace, readNames, logger, cache, commandId, intakeVersion, now })`
  returns a `TransformDataContext` with `stateFiles()`: the files of the run
  for the transform command to write. `readNames` is the name reader, and
  `cache` the source's call cache, which holds its saved matches.
- `personnel-resolver.ts:arrestOfficerMatchRequest` - `(record, badge, name)`
  returns the request the match of an arrest officer entry is saved under:
  the arresting agency, the badge as written and the name as written (null for
  an entry with no name).
- `arrest-officers.ts:linkArrestOfficers` - `(deps, { agencyId, bookings, entries })`
  returns the link of each officer entry and the badge numbers to set
  (`ArrestOfficerLinks`), and the two files `arrest-officer-tcole-ids.csv`
  and `arrest-badge-report.json` (ADR 0051, ADR 0044). The data context's
  `linkArrestOfficers` calls it.
- `arrest-officers.ts:ArrestOfficerDeps`, `ArrestRosterPerson`,
  `SavedArrestOfficerMatch`, `TransformStateFile` - types; what
  `linkArrestOfficers` reads and saves through, a person of the agency with
  the person's rows, the value of a saved match, and a file's name and
  content.
- `arrest-officers.ts:TCOLE_ROSTER_NAMESPACE`, `TCOLE_ID_FILE`,
  `BADGE_REPORT_FILE` - the namespace whose `Personnel` source name is the
  `PUBLIC_GUID`, and the names of the two files.
- `source-order.ts:planSourceOrder` - `(sources)` returns
  `{ order, edges, skipped }`.
- `source-order.ts:topologicalOrder`, `source-order.ts:consumesOf` - ordering
  helpers.
- `source-order.ts:SourceProduces`, `OrderEdge`, `SourceOrderPlan` - the
  input, edge and result types of `planSourceOrder`.
- `read-xlsx.ts:readXlsx` - `(filePath, sheet?, requiredColumns?)` returns
  one object per row.
- `assert-required-columns.ts:assertRequiredColumns` -
  `(available, required, context)`.
- `employment.ts:reconstructEmployment` -
  `(events, affiliations, agencyAffiliations?)` returns
  `{ assignments, issues, rows }`. `rows[i]` is the outcome of `events[i]`.
  A `leave` event ends a period on its date. An `end` event that follows it at
  that agency, with no period open and no start between, moves that period's
  end to its own date; a `continue` event there attaches to that period and
  leaves its end on the leave date. Such an `end` or `continue` that fits no
  one period on leave gets the outcome `ambiguous-position`, and each of those
  periods stays, ending on its leave date.
- `employment.ts:EmploymentEventInput`, `EmploymentAffiliation`,
  `EmploymentEpisode`, `EmploymentRowOutcome` - the input and result types of
  `reconstructEmployment`. An `EmploymentEpisode` carries `active`, true when an
  affiliation of the agency is active.
- `state.ts:sourceStateDir` - `(env, sourceId)` returns
  `<workspace>/state/<sourceId>` and creates it.
- [parse](./parse/README.md) - readers for shapefiles, GeoJSON and ZIP
  archives.

## Invariants

- `index.ts:transformSource` - exit code 1 when a source that is not
  standalone has no input paths. With the deps from
  `buildTransformSourceDeps`, empty paths reject first with the
  snapshot-mismatch error unless the acquired snapshot is also empty.
- `index.ts:transformSource` - exit code 1 with
  `emitted undeclared kind(s)` when the source emits a kind missing from its
  `produces`.
- `index.ts:sourceInputDir` - throws `index.ts:NoAcquiredInputError` when the
  source has no acquired input.
- `index.ts:buildTransformSourceDeps` - `beginCompletion` writes the
  `started` completion record first. It then throws
  `No completed acquisition for transform.` or
  `Transform paths must exactly match the completed acquired snapshot.`
  `transformSource` calls it before the no-paths check.
- `source-transform.ts:recordOrigin` - throws
  `Source namespace and source ID must be supplied together.`, and throws
  `Invalid source id: <namespace>` for a namespace that
  `assertValidSourceId` rejects.
- `load-source-module.ts:loadSourceProduces` - throws
  `Source <id> must declare a produces array` when the source has no
  `produces`. `src/cli/source-discovery.ts:loadIntakeSource` checks the array
  and its kinds when the source is loaded.
- `load-source-module.ts:loadSourceModule` - throws
  `Source <id> does not support transform`.
- `load-source-module.ts:loadSourceAcquire` - throws
  `Source <id> does not support acquire`.
- `emit-sink.ts:createEmitSink` - `emit` throws after `flush`, for a kind
  other than `LocationPathGeometries`, and on a duplicate key.
- `exclusion-annotations.ts:attachExclusionEvidence` - throws when more than
  one licensing authority is mapped for the namespace. For each exclusion it
  throws unless exactly one authority owns it: one that is mapped, or one
  that already carries that exclusion for the namespace. When no authority is
  mapped for the namespace or carries exclusions for it, it does not throw and
  returns the manifest unchanged: the exclusion is only in the log.
- `arrest-officers.ts:linkArrestOfficers` - links an officer entry only by its
  TCOLE ID: the person the `Personnel` record of that `PUBLIC_GUID` in
  `gov/texas/tcole` is mapped to, on the person's agency_personnel row at the
  agency that started last; when a link of the booking and role is loaded on
  another row of that person, on that row, so a loaded link gets no second
  link beside it (`agencyPersonnelId`; `currentAgencyPersonnelId` is always
  the row that started last). It never reads `agency_personnel.badge_number` to
  link. The TCOLE ID of an entry comes from the placed file, then from the
  saved match of its badge and name, then from the filling: the badge names an
  officer when it is a plain-case badge (`shared/names/plain-case.ts`), the
  name when it is one officer's by the exact-name rule
  (`shared/names/exact-name.ts`) or, when it is not, has a saved name match
  with one officer of the agency; the entry is filled when one of the two
  names an officer, and when they name two officers it is the named
  officer's. A filled match is
  saved once, by the badge and the name as written, and a later run uses it
  and works nothing out. An entry that gets no officer saves nothing. It
  throws
  `<namespace>: the TCOLE ID <id> of the <role> officer of booking <booking> is not the PUBLIC_GUID of a person with an agency_personnel row at the arresting agency.`
  before anything is saved. A person's own `PUBLIC_GUID` is the one TCOLE
  source record ID in the person's `data_source_values` that the mapping maps
  to the person; a person with none is not filled and is in the report. It
  changes no saved name match and no loaded link; the report lists each
  loaded link that is not the run's. The report names an officer by the
  source's own ID and holds no canonical ID.
- `personnel-resolver.ts:createTransformDataContext` - `resolvePersonnel`
  throws when an agency source ID maps to no canonical agency, when the agency
  is not in the database or has more than one row of location and filing
  period, when a saved match cannot be read, and with
  `<namespace>: AI gave <n> answer(s) for <m> text(s).` when AI gives a
  different number of answers than the texts sent to it. A failed agency read
  is not kept, so a later call reads the agency again.
  - `resolvePersonnel` takes a list of `{ record, agencyIds, text, recordDate }`
    and gives the results of each, in order: one for each person the text
    names (`{ agencyPersonnelId }`, `no-officer` or `not-a-person`), so one
    text can have links and reasons together; or, for a text it cannot read
    as people, one reason for the whole text (`not-a-person`, `no-officer`,
    `name-unknown` or `ai-not-reached`). A text whose AI names are all Doe
    names gives one `not-a-person`. Two names that fit one officer give two
    links, on the run that matches the text and, from the saved match, on
    every later run (owner, 2026-12-21).
    Queries of one call with the same record and `textKey(text)` are
    matched once, against the agencies of all of them, and each gets that
    result. Merged queries with two record dates throw, naming the record
    and the SHA-256 of the text's `textKey`, not the text (owner,
    2026-12-22). It matches names with
    [`src/shared/names`](../../shared/names/README.md), and only with officers
    of the given agencies whose agency_personnel row is in range on the record date: started by
    it, and for a `filed` date not ended more than the state's filing period
    before it. It tries each agency given, and links a person only when
    officers fit at one agency and no other; with no agency it returns the
    saved match or a reason, and asks AI nothing (owner, 2026-12-24). When
    several officers of one agency fit, it links the closest name
    fit, then the longest service, then the first agency_personnel row by ID.
  - It throws, naming the agency and its location path, for a `filed` text
    with no saved match when any officer of the agency has an
    agency_personnel row with a known end and the agency has no filing
    period.
  - It saves each text's match in the source's call cache (operation
    `officer-match`), under a key of the record and a SHA-256 of
    `textKey(text)`, as the results of the text (`results`: a link for each
    person matched and the reason of each person not matched; owner,
    2026-12-22, ruling A), once, and only when at least one person matched
    (owner, 2026-12-21). A saved value
    of the earlier shape (`agencyPersonnelIds`) cannot be read and stops the
    transform. It looks up the saved match first and returns it as is: no
    officer lookup, no reading of names, no AI call, no check of the database,
    no log, and no new outcome. Only a text with no saved match is matched.
  - It asks AI who a text names when the text is not a plain name, once for all
    such texts. When AI is not reached, the result is `ai-not-reached` and
    nothing is saved, so the next `data transform` asks again, except in
    `org/policeconduct/submissions`, whose transform stops on
    `ai-not-reached` and on `name-unknown` (owner, 2026-12-22). An answer of a changed shape stops the run (owner,
    2026-12-22).
  - The log has each record date that is not a date, each AI answer of names
    or of no person whose text linked nobody (not an answer that the name is
    unknown), and, every time, the number of texts not asked because AI was
    not reached, 0 included.
  - `agencyOfPersonnel` gives the source's own ID of the agency of a matched
    agency_personnel row, so the PSV mapping report names the linked row's own
    agency (ruling P, owner, 2026-12-22). It writes no ledger record. It
    throws for a source ID with no agency_personnel row in the ledger or the
    database, and for an agency the source has no recorded ID for (the
    design's checks).
  - `personOfPersonnel` gives an opaque value for the person of a matched
    agency_personnel row (the SHA-256 of the namespace and `personnel_id`),
    the same for every row of one person, to tell whether two rows are one
    person; it is never a canonical ID. It writes
    no ledger record and has the same first two errors. Only submissions uses
    it, for the stop on two rows of one person (owner, 2026-12-22), and only
    for a submission with two or more links.
  - `resolveAgency` returns `null` for a normalized name shorter than 3
    characters. Otherwise it returns `null` unless exactly one agency's stored
    name or alternate name matches the normalized name, in `state` when it is
    given. The normalized name
    writes `Independent School District` as `ISD`, and a county constable's
    precinct, in any of the source spellings, as
    `<county> County Constable Precinct <n>`, as the stored agency names do.
- `source-order.ts:topologicalOrder` - throws
  `Source dependency cycle among ...`.
- `read-xlsx.ts:readXlsx` - throws when the named worksheet is absent, and
  when a column in `requiredColumns` is missing from the header row. It
  returns `[]` when no sheet is named and the workbook has no worksheet.
- `assert-required-columns.ts:assertRequiredColumns` - throws when a required
  column is missing.
- `state.ts:sourceStateDir` - throws for an invalid source ID
  (`assertValidSourceId`), the errors of `intakeWorkspace`, and when the state
  directory cannot be created.

## Side Effects

- `index.ts:transformSource` - reads `DATABASE_URL`; when it is set and not
  blank, connects
  to the database and reads the workspace (through `intakeWorkspace`) for the
  call cache, the ledger and the name reader;
  runs the source's `transform` function; writes log lines, including the
  exclusion and accounting totals, through the command log that
  `deps.makeWorkspace` opens, records a caught error as that log's last
  record and closes the log when it returns. It also:
  - reads the source's excluded records from the state directory
    (`deps.loadExcludedRecords`), and logs each one whose record is not in
    the output;
  - reads the system clock for the `validationDate` it passes to the source;
  - writes each file of the run that the data context made (`stateFiles()`:
    `arrest-officer-tcole-ids.csv` and `arrest-badge-report.json`, for a
    source that called `linkArrestOfficers`) into the source's state
    directory, after the Artifacts are written and before the transform is
    recorded as complete; a run that fails writes none;
  - reads every input file for the digest (`index.ts:digestOfPaths`, not
    exported), which is the first 16 hex characters of a sha256;
  - writes the `SourceNameToCanonicalId` ledger through the data context
    when `DATABASE_URL` is set.
- `index.ts:buildTransformSourceDeps` - creates the source's state directory
  (`sourceStateDir`); imports the source module to read `standalone` and
  `produces`; `makeWorkspace` creates a command directory and opens its
  command log with `options.terminal` as its terminal; `writeEnvelope`
  writes the `Artifacts` file there; `beginCompletion` and `complete` write
  the transform completion record.
- `emit-sink.ts:createEmitSink` - `emit` writes one `LocationPathGeometry`
  file per record under `geometries.LocationPathGeometries.records/` in the
  workspace directory; `flush` writes `geometries.LocationPathGeometries.yaml`
  there, and writes nothing when no record is kept; `records` reads each
  record file back. A record file that `keep` drops stays on disk.
- `personnel-resolver.ts:createTransformDataContext` - `select` on
  `agency_personnel`, `personnel`, `agency`, `agency_alternate_name`,
  `location_path`, `site_location_ancestor` and `state_filing_period`; reads the
  `SourceNameToCanonicalId` ledger and, through `ledger.sourceIdFor`, writes
  a new source ID to it when a resolved record has none; reads and appends the
  `officer-match` call results in
  `<workspace>/state/intake/namespaces/<namespace>/CallResult`.
  `linkArrestOfficers` also selects on `arrest` and `arrest_agency_personnel`,
  reads the `Personnel` mapping of `gov/texas/tcole`, reads the
  `officer-match` call results, and reads and appends the
  `arrest-officer-match` call results in the same folder.
- `load-source-module.ts:loadSourceModule` - imports the source's
  `intake.source.ts` module.
- `read-xlsx.ts:readXlsx` - reads one `.xlsx` file.
- `state.ts:sourceStateDir` - takes the workspace from `intakeWorkspace(env)`;
  creates `<workspace>/state/<sourceId>`.

## Verification

- Run: `npx vitest run test/cli/transform`
