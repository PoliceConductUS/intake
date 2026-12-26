# services

## Overview

One client for each outside service intake calls through the cache of call
results and files (ADR 0039): CourtListener, the Anthropic API, the `claude`
program, file downloads, and the programs that read a PDF's text. A client
builds the request, looks in the cache, calls the service only when no outcome
stands, records the outcome, and returns a result, a failure of the one item
asked for, or `skipped` when the service has gone down.

The cache, time, the wait between retries and `fetch` are passed in. The
clients of one command are built by `src/cli/service-clients.ts`.

## Interface

Every client method returns one of three results:

- `{ status: "succeeded", ..., outcome }` - the value, and the `CallOutcome`
  it came from.
- `{ status: "failed", error: { kind: "item", message }, outcome }` - a
  failure of the one item. A model answer that does not fit its schema has
  kind `shape` instead: a changed shape, which stops the run: the person-name reader, the
  complaint summary and the PSV article reader each stop on it, never taking
  it for a bad item (owner, 2026-12-22). An item failure that `cachedCall` records is
  cached for 24 hours; after that the call is made again. A failure found
  while reading a saved answer (a file that is not JSON or does not fit) is
  not recorded. What follows it differs by client: for CourtListener the
  caller may force one request at once; the PDF text client reads the PDF
  again once; the inference and claude-code clients throw.
- `{ status: "skipped", service, retryAfter }` - the service is down. The
  caller leaves alone whatever the call would have filled.

A service that is down before the first call throws
`client-base.ts:ServiceUnavailableError`.

Clients:

- `index.ts:createServiceClients` - `(deps)` returns
  `index.ts:ServiceClients`:
  `{ courtListener, inference, claudeCode, download, pdfText, skips() }`.
  `deps` is `client-base.ts:ClientDeps` plus `fetch`, `env` and the optional
  `runCommand` of the PDF text client, `runClaude` of the Claude
  subscription client and `requestIntervalMs` of the CourtListener client; the
  CourtListener client reads `env.COURTLISTENER_API_TOKEN` and the inference
  client `env.ANTHROPIC_API_KEY`. `skips()` returns the
  `client-base.ts:ServiceSkips` of every client.
- `courtlistener-client.ts:createCourtListenerClient` - `(deps)` with
  `fetch`, `readToken`, optional `timeoutMs` and optional `requestIntervalMs`
  (the wait between requests, by default `Math.ceil(60_000 / 70)` ms); returns
  `courtlistener-client.ts:CourtListenerClient`:
  - `searchComplaints({ names, courts, filedAfter }, { refreshAfterMs, force }?)` -
    a search of documents (`type=rd`) whose `plain_text` has one of the
    phrases of `complaintSearchPhrases(names)`, joined by `OR`, and whose
    `description` or `short_description` has "complaint". Succeeded:
    `{ results }`, the hits of every page as CourtListener gave them.
    `force: true` skips the saved answer and any running call for the same
    request.
  - `docketEntries(docketId, { refreshAfterMs, force }?)` - succeeded:
    `{ entries }`, the entries of every page. `force: true` skips the saved
    answer and any running call for the same request.
  - `docketParties(docketId, { refreshAfterMs, force }?)` - succeeded:
    `{ parties }`, every party of the docket, not only those in its caption.
    `force: true` skips the saved answer and any running call for the same
    request.
  - `docket(docketId, { refreshAfterMs, force }?)` - succeeded: `{ docket }`,
    the one object of `dockets/<id>/`, checked with zod for the fields intake
    reads (`absolute_url`, `court_id`, `docket_number`, `case_name`, `cause`,
    `date_filed` as text, null or missing; `date_terminated` also blank or a
    real day). A saved docket that does not fit is `failed` with kind `item`,
    `CourtListener's answer for <url> does not have the expected shape (<problems>).`,
    so the acquire's forced request runs (owner, 2026-12-22). `force: true`
    skips the saved answer and any running call for the same request.
  - `saved(outcome)` - true when the outcome was saved by an earlier command,
    not made by this one. The acquire forces one `parties` or search request
    when a saved answer cannot be read (ruling d, owner, 2026-12-21), and
    one docket request when a saved docket answer cannot be read (ruling M,
    owner, 2026-12-22). It forces one `docket-entries` request when the
    answer failed or cannot be read, or a document the search returned is
    missing or blank (ADR 0039, 3a). `data generate` forces one
    `docket-entries` request for a complaint summary when the saved answer
    cannot be read (ruling F, owner, 2026-12-22).
  - `skips()`.
- `courtlistener-client.ts:searchComplaintsRequest`,
  `courtlistener-client.ts:docketEntriesRequest`,
  `courtlistener-client.ts:docketPartiesRequest`,
  `courtlistener-client.ts:docketRequest` - the `CallRequest` of each
  operation: `service: "courtlistener"`, `operation: "search"`,
  `"docket-entries"`, `"parties"` or `"docket"`, and the `url` of the first
  page (`"docket"` has one object, not pages).
- `courtlistener-client.ts:nameSpellings` - `(name)` returns the spellings
  CourtListener treats as different: a name with an apostrophe, or with the
  word "Sheriffs", with a straight apostrophe, a curly one and none. A slash,
  a backslash or a double quotation mark becomes a space.
- `courtlistener-client.ts:complaintSearchPhrases` - `(names)` returns every
  spelling of the names, each once, sorted.
- `courtlistener-client.ts:REFRESH_ENTRIES_MS` - 120 days: how long a saved
  CourtListener answer is used before it is asked for again.
- `courtlistener-client.ts:docketIdFromUrl` - `(url)` returns the docket ID
  of `https://www.courtlistener.com/docket/<id>/...`, or `undefined`.
- `inference-client.ts:createInferenceClient` - `(deps)` with `readApiKey`
  and optional `fetch` and `timeoutMs`; returns
  `inference-client.ts:InferenceClient`:
  - `structuredAnswer` -
    `({ model, prompt, text, inputName, schema, maxTokens, effort?, runId? })`;
    a call with a new `runId` is never answered from the cache. Succeeded:
    `{ value, model }`, the model's answer parsed by `schema` and the model
    the response names. `prompt` is sent as the system prompt and
    `text` as the user message.
  - `skips()`.
- `inference-client.ts:structuredAnswerRequest` - the `CallRequest`:
  `service: "anthropic"`, `operation: "messages"`,
  `parameters: { maxTokens, effort?, runId?, outputSchema }`, `prompt`, and
  `inputs: [{ name: inputName, sha256 }]` with the SHA-256 of `text`. It does
  not hold `model`.
- `inference-client.ts:inferenceClient` - `(base, requestOf, ask)` returns the
  `InferenceClient` both clients share.
- `claude-code-client.ts:createClaudeCodeClient` - `(deps)` with the optional
  `runClaude`; returns an `InferenceClient` that asks through the `claude`
  program and the Claude subscription it is logged in to. `maxTokens` is not
  used: the program has no such option. Output that is not JSON is an
  outage. JSON output that does not fit the program's answer shape, or a
  `claude auth status` answer that does not fit, throws
  `claude gave an answer of a changed shape (<problems>).` or
  `claude auth status gave an answer of a changed shape (<problems>).`
  (owner, 2026-12-22).
- `claude-code-client.ts:claudeCodeRequest` - the `CallRequest`:
  `service: "claude-code"`, `operation: "print"`,
  `parameters: { effort?, runId?, outputSchema }`, `prompt`, and `inputs` as in
  `structuredAnswerRequest`.
- `claude-code-client.ts:ClaudeRunner` - type; `(args, input)` returns what
  the command printed.
- `download-client.ts:createDownloadClient` - `(deps)` with `fetch` and
  optional `timeoutMs`; returns `download-client.ts:DownloadClient`:
  - `download(url, { fetch?, refreshAfterMs? }?)` - succeeded: `{ file }`, the
    `StoredBinaryFile` (`{ envelope, bytes, filePath }`). A `fetch` given here
    is used for this download's `GET` in place of the client's. The host's
    check keeps the `fetch` of the first download from that host.
  - `skips()`.
- `download-client.ts:downloadRequest` - the `CallRequest`:
  `service: "download"`, `operation: "get"`, `url`.
- `pdf-text-client.ts:createPdfTextClient` - `(deps)` with the optional
  `runCommand`; returns `pdf-text-client.ts:PdfTextClient`:
  - `extractText(file)` - `file` is a `StoredBinaryFile`. Succeeded:
    `{ text }`, a `pdf-text-client.ts:DocumentText` (`{ pages }`, each page
    `{ page, method: "text" | "ocr", text }`), and the outcome of the last
    page read, or of the page count when the file has no pages.
  - `skips()`.
- `pdf-text-client.ts:pdfPageCountRequest`,
  `pdf-text-client.ts:pdfPageTextRequest` - the `CallRequest` of each
  operation: `service: "pdf-text"`, `operation: "page-count"` with no
  `parameters`, or `"page-text"` with
  `parameters: { page, ocrDpi, minTextLayerChars, ignoredTextLayerLines }`,
  where `ignoredTextLayerLines` is the source of `COURT_HEADER_STAMP`; both
  have `inputs: [{ name: "pdf", sha256 }]`.
- `pdf-text-client.ts:extractDocumentText` - `(pdfPath, run?)` returns the
  `DocumentText` of a file with no cache; the Minnesota POST acquire uses it.
- `pdf-text-client.ts:needsOcr` - `(textLayer)`; true for a page with fewer
  than 40 characters that are not white space in its text layer, not counting
  any line that is the court's header stamp ("Case … Page N of N"); a scanned filing's
  text layer holds only that stamp (`pdf-text-client.ts:COURT_HEADER_STAMP`, not
  exported).
- `pdf-text-client.ts:parsePageCount` - `(pdfinfoOutput)` returns the page
  count.
- `pdf-text-client.ts:CommandRunner` - type; `(command, args, options?)`
  returns the command's standard output, followed by its standard error when
  `options.stderr` is `true`. `options.timeoutMs` is the run's time limit.
- `pdf-text-client.ts:runCommand` - the `CommandRunner` that runs the
  program.
- `pdf-text-client.ts:ProgramRunFailure` - the error of a run that was
  killed.

The base:

- `client-base.ts:createServiceClientBase` - `(deps)` with `service`,
  `check` and an optional `recheck` (asked after a call fails through every
  retry; the check when not given); returns `{ service, cachedCall, jsonResponse, binaryFile, skips }`.
  - `cachedCall(request, call, { refreshAfterMs, force }?)` returns
    `client-base.ts:CachedCallResult`. With `force: true` it skips the standing
    outcome and any call already running for the same request, and appends
    the new outcome like any other. `call` makes one attempt and returns a
    `client-base.ts:CallAttempt`: `response`, `file`, `item-failure`,
    `shape-failure` (recorded with error kind `shape`) or `outage`.
  - `jsonResponse(outcome)` returns the response of a succeeded outcome.
  - `binaryFile(outcome)` returns the `StoredBinaryFile` an outcome names.
  - `skips()` returns `{ service, downAt?, skipped, retryAfter }`, or
    `undefined` when no call was skipped.
- `client-base.ts:ClientDeps` - `cache`, `commandId`, `intakeVersion()`,
  `now()`, `sleep(milliseconds)`, and optional `logger`, `maxRetries` (5) and
  `maxBackoffMs` (60,000).
- `client-base.ts:CallCache` - the cache a client is given: `readCallResult`,
  `appendOutcome`, `standingOutcome`, `readBinaryFile`, `writeBinaryFile`.
- `client-base.ts:httpGet` - `(fetch, url, { headers?, timeoutMs })` returns
  `{ kind: "answer", status, headers, body }` or `{ kind: "outage", message }`.
- `client-base.ts:httpFailure` - `(answer, url, now)` returns `undefined` for
  a 2xx status, an `outage` attempt for 401, 403, 429 and 5xx, and an
  `item-failure` attempt for any other status.
- `client-base.ts:retryAfterSeconds` - `(headers, now)` reads `Retry-After`
  as seconds or as a date.
- `client-base.ts:formatServiceSkips` - `(skips)` returns one line for each
  service: the service, when it went down in this command, the calls skipped
  and the time to try again. A service whose calls were skipped only because
  of an outage saved earlier gets
  `<service>: <n> call(s) skipped while waiting after an earlier outage. Try again after <time>.`
- `client-base.ts:requireNoSkips` - `(sourceId, skips)`; throws when `skips`
  is not empty, so an acquire that skipped calls is not complete.
- Types: `client-base.ts:CallAttempt`, `CachedCallResult`, `ServiceCheck`,
  `ItemFailure`, `ServiceClientBase`, `HttpAnswer`;
  `courtlistener-client.ts:CourtListenerSearchResult`,
  `CourtListenerEntriesResult`, `CourtListenerPartiesResult`,
  `CourtListenerDocketResult`, `ComplaintSearch`;
  `download-client.ts:DownloadResult`; `inference-client.ts:InferenceEffort`,
  `StructuredAnswerInput`, `InferenceResult`; `pdf-text-client.ts:DocumentPage`,
  `DocumentText`, `PdfTextResult` - the shapes of the clients' inputs and
  results.

## Invariants

- `client-base.ts:cachedCall` - the order of work. A call with `force: true`
  skips steps 1 to 3: it is not fingerprinted here, does not share a call in
  progress, and does not use a standing outcome.
  1. The request is fingerprinted, which rejects a request that holds a key
     (see `CallResult` in [io](../io/README.md)).
  2. A second caller of a request that is still in progress shares the first
     caller's result.
  3. When the cache has a standing outcome, it is returned and the service is
     neither checked nor called. A standing outcome whose error is a service
     failure is returned as `skipped`.
  4. When the service is marked down, the call is `skipped`.
  5. `check` runs once for each client. When it reports the service down,
     `ServiceUnavailableError` is thrown for this and every later call, and
     nothing is recorded.
  6. `call` runs. An `outage` attempt is tried again up to `maxRetries` times
     after a wait: the service's `Retry-After`, or 1 s doubling each time,
     and never more than `maxBackoffMs`. An attempt that got further than the
     one before (`progressed`) starts the count of retries over.
  7. The outcome is appended to the cache. An outage that outlasted the
     retries is recorded as a failed outcome with error kind `service` and a
     `retryAfter` of the service's `Retry-After`, or one hour, after the
     failure; the service is then marked down for the rest of the command.
     Before that, `recheck` (the check when not given) is asked: when the
     service answers it, the failure is an item failure instead.
     An item failure is recorded with error kind `item` and a `retryAfter` 24
     hours later.
     A success is recorded with a `retryAfter` only when `refreshAfterMs` was
     given.
- `client-base.ts:cachedCall` - calls that reach the service run one at a
  time for each service. The download client has one service for each host,
  so downloads from different hosts can run at the same time.
- `client-base.ts:cachedCall` - an error thrown by `call` is not recorded and
  is thrown to the caller.
- `client-base.ts:cachedCall` - a JSON response over 256 KB, and every file
  answer, is stored as a `BinaryFile` with a download origin and named in the
  outcome's `file`. That needs the request's `url` and the attempt's
  `httpStatus`; without them it throws.
- `client-base.ts:incompleteAcquire(sourceId, lines)` returns the error
  `<sourceId>: the acquire is not complete. Run it again to make the skipped calls.`
  followed by one line for each entry of `lines`. The CourtListener acquire
  uses it with its skipped-case lines and the `formatServiceSkips` lines.
- `client-base.ts:requireNoSkips` - throws `incompleteAcquire` with the
  `formatServiceSkips` lines.
- `courtlistener-client.ts:createCourtListenerClient` - the check is
  `GET /api/rest/v4/courts/?page_size=1` with the token: no token, no answer,
  401, 403 or any other status that is not 2xx reports the service down. The
  token is sent only to `https://www.courtlistener.com`. Requests are spaced
  to 70 a minute (`requestIntervalMs`), under the account's limits of 75 a
  minute and 5,000 an hour. A page whose `next`
  is outside the API or repeats, or whose body is not `{ results: [...] }`,
  is an item failure. An attempt after an outage starts at the page that
  failed and keeps the pages already read. `docketEntriesRequest`,
  `docketPartiesRequest` and `docketRequest` throw on an ID that is not all
  digits, and `searchComplaintsRequest` on a search with no name or no court.
- `inference-client.ts:createInferenceClient` - the check lists one model:
  no key, no answer, 401, 403 or any other API error reports the service
  down. Before the first call that names a model, the client retrieves that
  model (`GET /v1/models/<model>`), once for each model: a 404 stops the
  command with `anthropic is not available: the model <model> does not exist.`
  and any other failure with the check's reason, and the call is not made.
  The SDK's own retries are off. A stop reason other than `end_turn`,
  an answer that is not JSON, and an API error with a 4xx status other than
  401, 402, 403 and 429 are item failures. An answer that does not fit `schema` is a shape
  failure, error kind `shape` (owner, 2026-12-22). A connection
  error, 401, 403, 402 (`billing_error`, an account or credit error), 429 and
  5xx are outage attempts. An outcome for a response that
  names a model records the HTTP status, the request ID, the stop reason and
  the token counts; a response that names no model records the HTTP status and
  the request ID only; an outage attempt records neither the request ID nor the
  token counts.
- `inference-client.ts:createInferenceClient` - the model is not part of the
  request, so two calls that differ only in `model` share one cache entry and
  the second makes no call. Every outcome records `requestedModel`, the
  `model` of the input. Every outcome that had a response records `model`,
  the `model` field of that response. A response whose `model` is missing or
  blank is a shape failure, error kind `shape` (`The response names no
model.`; the design's reading of the 2026-12-22 zod rule), as in the subscription client. `structuredAnswer`
  throws `A succeeded anthropic outcome does not name the model that answered.`
  for a succeeded outcome with no `model`.
- `claude-code-client.ts:createClaudeCodeClient` - the check is
  `claude auth status`: a program that cannot run, no login, or a login that is
  not a Claude subscription reports the service down. Output that is not JSON,
  or JSON that does not fit, stops the run as a changed shape (owner,
  2026-12-22). `ANTHROPIC_API_KEY` and
  `ANTHROPIC_AUTH_TOKEN` are taken out of the program's environment, so a key
  is never charged. Claude gets the prompt and the text with no tools, settings
  files, MCP servers or saved session. A text the API refuses with a 400, and an answer the program could not fit
  to `schema` after its own retries (`error_max_structured_output_retries`),
  are item failures: the model failed the schema it was given for that
  text, which is not a changed response shape, so the name reader asks again
  in halves and a text that still fails is `name-unknown`. An answer that
  does not fit `schema` (owner, 2026-12-22), and an answer that names no
  model (the design's reading of the 2026-12-22 zod rule), are shape failures, error kind `shape`, which stop the run. Output that cannot be read, and every other error such as a usage
  limit, is an outage attempt. The run-again check always reports the service
  down, so an outage attempt is never made an item failure. The model is not
  part of the request, as for the inference client.
- `download-client.ts:createDownloadClient` - each host is its own service,
  named `download <host>`, with its own check and its own down mark. The
  check is a `GET` of the host's root; any HTTP answer passes and no answer
  reports the host down. The file's content type is the response's
  `Content-Type` without parameters, or `application/octet-stream`. Its
  extension comes from a known content type, else from the URL's path, else
  `bin`.
- `pdf-text-client.ts:createPdfTextClient` - the check runs `pdfinfo -v`,
  `pdftotext -v`, `pdftoppm -v` and `tesseract --version`, all four, and
  reports the service down when any cannot be run, with one reason that names
  every such program:
  ``<programs> cannot be run; `mise install` provides the PDF tools (<program>: <error>; ...)``.
  `mise.toml` pins `conda:poppler` and `conda:tesseract`. A file has one call
  result for its page count and one for each page, each keyed by the file's
  SHA-256, so no result is too large for the cache to keep inline. A page is
  read from its text layer with `pdftotext -layout`; a page `needsOcr` is
  rendered at 300 dpi with `pdftoppm` and read with `tesseract`. The image is
  written under the real path of the temporary directory: on macOS tesseract
  cannot read a path that starts with `/tmp/`, which is what `os.tmpdir()` gives
  when `TMPDIR` is not set, as under `mise.toml`. The check reads the poppler
  version from `pdfinfo -v` and the tesseract version from
  `tesseract --version`; a program that reports none counts as one that cannot
  be run (`<program> did not report its version`). Every outcome records them
  as `toolVersions` (`{ poppler, tesseract }`). Every program run of the
  client has a time limit of 300 seconds. A command that exits with a
  status other than zero is an item failure of that file, with the message
  `<program> could not read the file: <error>`, where `<program>` is the one
  that failed (`pdfinfo`, `pdftotext`, `pdftoppm` or `tesseract`). A run that
  is killed (`pdf-text-client.ts:ProgramRunFailure`) is an item failure of
  that file too, with the message
  `<program> ran past its time limit of <n> seconds`,
  `<program> wrote more output than is kept` (over 64 MiB) or
  `<program> was killed (<signal>)`. Any other
  error is thrown. `pdf-text-client.ts:extractDocumentText`, which the
  Minnesota acquire calls, runs each program with no time limit. A status with no program run throws
  `pdf-text: a program exited with a status, but no program was run (invariant broken).`
  A saved answer of the wrong shape (a page count is a non-negative integer
  `pages`; a page is `{ page, method: "text" | "ocr", text }`), or a saved page
  whose `page` is not the page asked for, or a saved answer whose file is not
  JSON, makes the client read the PDF again once and append the fresh answer,
  which it uses (owner, 2026-12-21). A saved answer is one an earlier command
  saved. When the fresh answer, made in this command, cannot be used, it
  throws with no second read
  `pdf-text: the page count of <sha256> cannot be read (<problems>).`,
  `pdf-text: the text of page <n> of <sha256> cannot be read (<problems>).`,
  `pdf-text: the text of page <n> of <sha256> is the text of page <saved page>.`,
  or, when the fresh answer's file is not JSON,
  `pdf-text: the <page count of <sha256> | text of page <n> of <sha256>> cannot be read (<SyntaxError message>).`
- `courtlistener-client.ts` - a saved list answer (`search`,
  `docket-entries`, `parties`) whose `results` is not a list of objects is a failed call (an
  item failure) with
  `CourtListener's answer for <url> does not have the expected shape (<problems>).`
  A saved answer whose file is not JSON is a failed call (an item failure)
  too, with
  `CourtListener's answer for <url> is not JSON (<SyntaxError message>).`,
  so the acquire forces one request for a search or `parties` answer
  (ruling d), a `docket-entries` answer (ADR 0039, 3a) or a `docket` answer
  (owner, 2026-12-22). `data generate` forces one `docket-entries` request
  for a complaint summary when the saved answer cannot be read (owner,
  2026-12-22).
  `courtlistener-client.ts:isRecord` is exported (a JSON object: not null and
  not a list).
- `pdf-text-client.ts:parsePageCount` - throws
  `pdfinfo did not report a page count`.
- `pdf-text-client.ts:runCommand` - throws
  `<command> is not installed` when the command is not on the `PATH`, and a
  `ProgramRunFailure` for a run killed with `SIGKILL` past `timeoutMs`, a run
  that wrote more than 64 MiB, and a run a signal ended.

## Side Effects

- Every client reads and writes `CallResult` and `BinaryFile` envelopes
  through the `cache` it was given.
- `courtlistener-client.ts:createCourtListenerClient` - HTTP GET to
  `https://www.courtlistener.com/api/rest/v4/`.
- `inference-client.ts:createInferenceClient` - `GET /v1/models`,
  `GET /v1/models/<model>` and `POST /v1/messages` at the Anthropic API through `@anthropic-ai/sdk`.
- `download-client.ts:createDownloadClient` - HTTP GET of the URL and of its
  host's root.
- `pdf-text-client.ts:createPdfTextClient`,
  `pdf-text-client.ts:extractDocumentText` - run `pdfinfo`, `pdftotext`,
  `pdftoppm` and `tesseract` as subprocesses on the file's path, and create
  and remove a temporary directory for a page's image.

## Verification

- Run: `npx vitest run test/shared/services`
