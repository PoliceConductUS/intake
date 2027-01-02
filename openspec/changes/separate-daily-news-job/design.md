# Separate the daily news job from the intake CLI

## Words used here

- **The job**: the daily news job, today `sources/com/serpapi/landing-page-search/`, run by `.github/workflows/discover-news.yml`.
- **The job's state**: every file the job keeps between runs, below one prefix of the workspace bucket: `state.json`, one file per article URL, search results, and the roster, page data and aliases of each release. It also holds `domain-ranks.json`, which a person builds and the job only reads.
- **The workspace bucket**: the intake workspace bucket, which the job gets as `NEWS_PRIVATE_BUCKET`. The owner's workspace folder `production` is copied to and from its `production/` folder by the website repository's `npm run workspace:push` and `npm run workspace:pull`.

## Why

The job finds news about officers and writes it into the live pages of the website. It is an intake source run by `intake sources daily`, but it uses none of what a source is for: it has no acquire and no transform, and it never reads or writes the database. The owner's ruling (2027-01-01): too much of it is inside intake, and the job should be mostly independent.

The job's state also sits outside the workspace layout, at `production/daily-search/` in the workspace bucket. The owner's ruling (2027-01-01): the job's data files are written to the intake workspace, in the job's own namespace state, where the CLI will later be able to use them.

The job also keeps one file, `state.json`, that holds facts found nowhere else: which search term led to which article on which page, the articles found, when news first showed on a page, the search positions before and after, and when each term was last searched. The owner's ruling (2027-01-01): the job may keep `state.json`, but it must not be required. Every lasting fact goes in its own file that is written once, and `state.json` holds only the run in progress.

## Goals

- The job runs without the intake CLI commands and the source contract.
- The job's state is in the workspace at `state/com/serpapi/landing-page-search/` (ADR 0045), so it is kept with the rest of the workspace and nothing the job finds is lost.
- News still shows on the live pages the same morning the job finds it (owner, 2027-01-01).
- A missing `state.json`, or an older copy of it, loses no lasting fact (owner, 2027-01-01), except for a search or a batch that was in progress when it was lost (see "What is not covered").

## Non-goals

- **No import into the database.** How the CLI turns the job's state into coverage links is a later design (owner, 2027-01-01). This change only puts the state where that design can read it.
- No change to how the job finds, checks, ranks or publishes news. The rules in `discover-officer-news` stand.
- No change to the shape of a saved file other than `state.json`, and no change to what is searched, matched, ranked or shown.
- No website page or build code change, and no new repository. The job stays in the intake repository (owner, 2027-01-01).
- The open setup items in intake issue #112 (repository variables under Terraform, the Search Console service account, the Bedrock permission, the first manual run) are done after this change.

## What must not happen

- The job reads or writes the database.
- The job's state holds an officer or `agency_personnel` database ID (ruling of 2026-12-22, `release-page-updates`).
- A missing or older `state.json` loses a saved match, first-shown date or position comparison, or makes the job search a term again within its wait.
- A CLI command writes into the job's state.

## Constraints

- The job runs in GitHub Actions; the database is on the owner's computer.
- The workspace bucket keeps every version and deletes nothing.
- The job saves with conditional writes (it writes a file only when the file has not changed since it read it) and stops on a state file of an unexpected shape.
- The job's role may write only below one prefix of the workspace bucket. That prefix is set in the website repository's Terraform (`local.daily_search_prefix` in `infrastructure/bootstrap-policeconduct/release.tf`) and reaches the job as `NEWS_PRIVATE_PREFIX`.

## Approaches

### Where the job's code lives

1. **Its own repository.** Rejected by the owner: about 600 lines of shared news code and the URL rule would exist in two repositories.
2. **The intake repository, outside the CLI.** Its own folder and entry point; it imports the shared news files directly. **Chosen (owner, 2027-01-01).**
3. **The website repository.** Rejected: it would put code that decides content in the repository whose rule is to decide nothing.

### How the news reaches the database

The owner chose that the job keeps rewriting live pages and that its news also reaches the database through intake (2027-01-01, confirmed against ADR 0046 the same day). The second half is the later design. Writing a separate results file for an import, and importing it as an ordinary source, were drafted and set aside: the job's own state already holds everything an import needs, and the owner ruled that the state itself goes in the workspace.

### Where the job's state lives

1. **Leave it at `production/daily-search/`.** Rejected: it is outside the workspace layout, so no later CLI design can find it as a source's state.
2. **The job's namespace state, `production/state/com/serpapi/landing-page-search/`.** The place ADR 0045 gives for "a source's state that must survive across commands". **Chosen (owner, 2027-01-01).**

## Design

### The job's folder and entry point

The job's files move from `sources/com/serpapi/landing-page-search/` to `jobs/daily-news/`: `daily.ts`, `publication.ts`, `release-pages.ts`, `storage.ts`, `providers.ts`, `discovery.ts`, `aliases.ts`, `article-http.ts` and `README.md`. `intake.source.ts` is deleted. The folders `sources/com/serpapi/landing-page-search/` and `sources/com/serpapi/` (which would hold only a `README.md`) are deleted; no source of that name remains.

A new `jobs/daily-news/main.ts` is the entry point. It exports one function, `main()`, whose body is `await runDaily(undefined, dailyDeps(withParameterStoreSecrets(process.env)))`, and runs it only when the file is the program being run (the check `src/cli/index.ts` uses), so a test can import it. `withParameterStoreSecrets` is the existing reader in `src/cli/parameter-store-env.ts`; it reads `SERPAPI_KEY`, `SEARCH_CONSOLE_CREDENTIALS` and `NEWS_INFERENCE_API_KEY` from Parameter Store. `dailyDeps` is used as it is. `main.ts` does not call the CLI's two start-up functions: `loadCliEnvironment` (reads a local `.env` file) and `watchCommandLogs`. The job takes its settings from the environment it is started with.

`package.json` gets one script, with the Node options the job runs with today through the `cli` script (a release's officer pages need several GB):

```json
"daily-news": "NODE_OPTIONS=\"${NODE_OPTIONS:-} --max-old-space-size=12288 --max-semi-space-size=64\" tsx jobs/daily-news/main.ts"
```

`.github/workflows/discover-news.yml` runs `npm run daily-news` in place of `npm run cli -- sources daily com/serpapi/landing-page-search`. Its schedule, concurrency group and environment variables do not change.

The `daily` phase leaves the source contract, as ADR 0044 already says: it is taken out of `IntakeSource` (`src/cli/intake-source.ts`) and out of source discovery (`src/cli/source-discovery.ts`), and the `daily` subcommand of `sources` (`src/cli/sources/index.ts`) is deleted. No other source uses it.

The job keeps importing the shared files where they are: `sources/lib/news.ts`, `sources/lib/news-inference.ts`, `sources/lib/news-ranks.ts`, `sources/lib/personnel-names.ts`, `normalizeCoverageUrl` in `src/cli/import/artifacts/facades/coverage-resolvers.ts`, `src/shared/zod-problems.ts` and `src/cli/parameter-store-env.ts`.

Tests:

| Test today                                                                                                                                                 | After                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/sources/com/serpapi/landing-page-search/*` (seven files)                                                                                             | move to `test/jobs/daily-news/`. Each typed `NewsStorage` fake gains `listKeys`. The `production/daily-search/` prefix stubbed in `storage.test.ts` stays; the test passes with any prefix                                                                                                                                                                                                                                                                                                                                        |
| `daily.test.ts`                                                                                                                                            | the keys it pins change. The cases that read `comparisons`, `visible`, `articles` and `matches` from `state.json` read the new files; the case that seeds them in `state.json` seeds the new files; the case that asserts one article in `state.json` after a match asserts the `articles/` files instead (the seeded one and the one written at the match)                                                                                                                                                                       |
| `publication.test.ts`                                                                                                                                      | the README path it asserts changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `storage.test.ts`                                                                                                                                          | new case: `listKeys` returns every key below a prefix, across pages, relative to `NEWS_PRIVATE_PREFIX`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/sources/news/daily-integrity.test.ts`                                                                                                                | moves to `test/jobs/daily-news/`; the key prefix it pins changes; its seeded match becomes a `matches/` file with no `articles/` file, so the "Missing article" stop is still tested; the case that seeds a database ID in `state.json`'s articles seeds it in an `articles/` file; its `NewsStorage` fake gains `listKeys`; that case asserts the `articles/` file's shape error, which names its key; a new case seeds a `state.json` that still holds `articles` and asserts the `readState` error with its new fixed sentence |
| `test/sources/news/daily-secrets.test.ts`                                                                                                                  | moves to `test/jobs/daily-news/`; it pins no key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `test/sources/news/baseline.test.ts`                                                                                                                       | stays; it imports nothing from the job                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/cli/sources/daily-secrets.test.ts`                                                                                                                   | deleted with the `daily` subcommand it tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `test/cli/describe-sources.test.ts`: "includes a marked daily worker and ignores unmarked modules" and "runs the exported daily operation through the CLI" | both deleted with the `daily` phase; "ignores unmarked directories…" in the same file still covers unmarked modules                                                                                                                                                                                                                                                                                                                                                                                                               |
| new case in `test/cli/describe-sources.test.ts`                                                                                                            | `com/serpapi/landing-page-search` is not among the sources                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| new `test/jobs/daily-news/main.test.ts`                                                                                                                    | `main()` passes the Parameter Store values to `dailyDeps`, with `parameter-store-env.js` and `daily.js` mocked; this covers the `acquire-secrets` scenario for `npm run daily-news`                                                                                                                                                                                                                                                                                                                                               |
| new `test/jobs/daily-news/state-not-required.test.ts`                                                                                                      | the four checks under "`state.json` is not required" below, and: an existing `visible/` file is kept when a second batch returns another instant                                                                                                                                                                                                                                                                                                                                                                                  |

`tsconfig.json` `include` gains `jobs/**/*.ts`. `test/architecture.test.ts` scans `src/` and `sources/` only; `jobs/` stays outside it, because its rules are about sources and the CLI.

### The namespace name

The job keeps the namespace `com/serpapi/landing-page-search`. It is the source namespace on every source ID the job has published in pages, and it names the job's state folder.

`aliases.ts` takes that name from its folder under `sources/` (`moduleSourceNamespace`), which throws for a folder outside `sources/`. `jobs/daily-news/aliases.ts` exports `newsNamespace` as the constant string `com/serpapi/landing-page-search` and drops its import of `src/cli/source-namespace.ts`.

### The job's state in the workspace

`NEWS_PRIVATE_PREFIX` becomes `production/state/com/serpapi/landing-page-search/`, and every key the job uses is relative to it. Today the keys built in `daily.ts` begin with the namespace and the `builds/` keys do not; after this change none does:

| Today, below `production/daily-search/`                                             | After, below `production/state/com/serpapi/landing-page-search/` |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `com/serpapi/landing-page-search/state.json`                                        | `state.json`                                                     |
| `com/serpapi/landing-page-search/domain-ranks.json`                                 | `domain-ranks.json`                                              |
| `com/serpapi/landing-page-search/urls/<hash>.json`                                  | `urls/<hash>.json`                                               |
| `com/serpapi/landing-page-search/<paragraph hash>/index.json`                       | `<paragraph hash>/index.json`                                    |
| `com/serpapi/landing-page-search/searches/…`, `outcomes/…`, `batches/…`, `review/…` | `searches/…`, `outcomes/…`, `batches/…`, `review/…`              |
| `builds/<release>/data/roster.json`, `alias.json`, `<page path>index.json`          | the same                                                         |

The key move is one line: in `daily.ts`, `const prefix = newsNamespace + "/"` becomes an empty prefix. `aliases.ts`, `release-pages.ts` and `storage.ts` build only `builds/…` keys and do not change for this. The move changes no file's shape; a saved file that holds another file's key as a value holds the new key.

`publication.ts` names the README in its recovery error text (`RECOVERY`), and `publication.test.ts` asserts it; both take the new path `jobs/daily-news/README.md`. The moved README is rewritten where it names the old folder, the old keys, `sources daily`, or what `state.json` holds and what deleting it does.

`storage.ts` keeps working as it does: the bucket from `NEWS_PRIVATE_BUCKET`, the prefix from `NEWS_PRIVATE_PREFIX`, conditional writes. The job never builds a workspace path on a disk.

**The prefix reaches the job through a repository variable.** Terraform sets the prefix the job's role may write below and publishes it in the output `intake_news_configuration`. The workflow reads `vars.NEWS_PRIVATE_PREFIX`, which a person sets from that output (issue #112 puts these variables under Terraform). A variable left at the old value fails closed: the role denies every write.

**Nothing is moved.** The job has not run in production, so no state exists to carry over. `production/daily-search/` holds two files from a website build of 2026-12 (`builds/2c594baf…/data/alias.json` and `dynamic.json`). The job does not look there after this change and starts a release with no alias file, as it does today on a first run. The two files stay where they are; the bucket deletes nothing.

**Files a person places.** `domain-ranks.json` and a hand correction (`correctedSelector` in a `urls/<hash>.json`) are put directly in the bucket at the new keys, with the owner's own AWS access, as today. The accepted requirement "A manual acquire uses the folder structure of an automated one" is about a source's input; the `workspace-state-layout` delta says so in that requirement.

### `state.json` is not required

Today `state.json` is the only place six things are kept. Each gets a home of its own, and `state.json` keeps only the run in progress.

| Fact                                                 | Today, only in `state.json`   | After: one file per fact, written once                                                                                                                                                                         |
| ---------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A search term led to an article on an officer's page | `matches`                     | `matches/<h>.json`, `h` from term, page path and article key. Fields: `term`, `path`, `articleKey`, `matchedAt`. Written only where `state.matches.push` runs today                                            |
| Each matched article                                 | `articles`                    | `articles/<h>.json`, `h` is `hash(JSON.stringify(article))`. Fields: `article` (the one `addReleaseArticle` returns at the match, read through `articleShape` as `state.json`'s articles are today), `savedAt` |
| When an article first showed on an officer's page    | `visible`                     | `visible/<h>.json`, `h` from page path and article key. Fields: `path`, `articleKey`, `visibleAt` (the instant, or `null` for news a release already showed)                                                   |
| Search position before and after                     | `comparisons`                 | `comparisons/<h>.json`, `h` from term, page path and article key. Fields: `term`, `path`, `articleKey`, `before`, `after` (each through the existing `observationShape`)                                       |
| When a term was last searched                        | `termSearches`                | `term-searches/<run ID>-<queue index>.json`. Fields: `term`, `receivedAt` (of the search's first result page)                                                                                                  |
| When the job first ran on a release                  | `releaseId` (the latest only) | `releases/<release ID>.json`. Fields: `releaseId`, `startedAt`                                                                                                                                                 |

`<h>` is the job's existing `hash()` (sha256, hex) of `JSON.stringify` of the listed values in the listed order. The article key is `keyOf(article)`, not resolved through aliases; the job resolves it when it reads, as `visibleAt` does today. Each file is read through a strict shape, and a file of another shape stops the run with an error naming its key. The search outcome files do not change.

**When each file is written.** All with the create-only write the job already uses for outcomes (`writeJson(key, value, null)`). `savedAt` and `matchedAt` are `clock().toISOString()` at the write; `startedAt` is set in step 1.

1. The job first runs on a release: the `null` first-shown files for the news that release already showed, where those entries are set today, then the `releases/` file, whose `startedAt` is `clock().toISOString()` taken before step 1 writes anything. A run that stops in between writes the rest on the next run. A release whose `releases/` file exists is not a new release for these two steps, with or without `state.json`. Setting `state.json`'s `releaseId`, deleting the queue and saving still run whenever its `releaseId` differs from the release, as today.
2. The first result page of a search is saved: the `term-searches/` file, where `termSearches` is set today.
3. An article is matched: the `articles/` file, then the `matches/` file, then `state.json` with the `pending` batch, then `publish`.
4. `publish` returns a page's instant: the `visible/` file for each officer page of the batch, where `state.visible` is set today.
5. The outcome, then `state.json` without the queue, as today.
6. Both positions of a match are measured: the `comparisons/` file.

**The first file wins.** When one of these files already exists, the job keeps it and does not compare. That is what `state.json` does today: an existing first-shown date is kept. Outcome files keep today's rule (a different outcome stops the run).

**Every run starts from those files.** Before it searches, the job lists `releases/`, `matches/`, `articles/`, `visible/`, `comparisons/` and `term-searches/` and builds:

- `articles`: the same list today's code reaches by adding over time. The `articles/` files saved before the current release's `startedAt` are added in `savedAt` order, then key order; then the current release's news from `releaseRoster`, as the release block does today; then the `articles/` files saved at or after it, in the same order. On a release's first run, before its `releases/` file exists, every existing `articles/` file is before it. Each is added with `addReleaseArticle`. This replaces the article loop of the release block.
- `matches`, first-shown dates and comparisons: from their files.
- Term wait times: the latest `receivedAt` of each term.

**`state.json` holds only the run in progress**: `releaseId`, `queue` and `pending`. Its shape loses `articles`, `matches`, `termSearches`, `visible` and `comparisons`, and the fixed sentence of its shape error (`readState`) becomes: "Deleting it drops the queue and the pending batch, so first confirm its pending batch is empty or finish that batch with the code that wrote it. Then delete it to start the run again."

- With no `state.json`, the job has no queue and no pending batch, and picks its next search as it does after a finished run.
- With an older `state.json`, one new rule at the start of every run, before the `pending` check and whatever `pending.advance` is: when the outcome file of the queue's current search (`outcomes/<queue.runId>/<queue.index>.json`) already exists, a pending batch is still sent to `deps.publish` (`publishDestinations`, which returns at once, its checkpoint being complete) and its `visible/` files written, `advance()` is not called, `pending` and the queue are deleted, and `state.json` is saved. A queue with no saved outcome is continued, as today, unless `state.json`'s `releaseId` differs from the release (step 1 above).

**One new storage operation.** `NewsStorage` (`storage.ts`) gains `listKeys(prefix): Promise<string[]>`, every key below a prefix, relative to `NEWS_PRIVATE_PREFIX` (S3 `ListObjectsV2`, all pages). The job's role already has `s3:ListBucket` on its prefix.

**How this is checked** (`test/jobs/daily-news/state-not-required.test.ts`, over an in-memory `NewsStorage` like `memory()` in `publication.test.ts`, extended with `listKeys` and a second release, and the real `publishDestinations`; `createId` and `Date` are faked so every way gets the same IDs and instants, and no run ID repeats). One scenario of runs contains: a match; a second term matching the same article on the same page; a new release that shows an article the job saved earlier; a run seven days after a first-shown date, so a comparison is measured; and a term reaching the end of its 168-hour wait.

1. Kept and removed. The scenario runs once keeping `state.json` and once with it removed before every run. Every published page, the home page ranking, every `matches/`, `articles/`, `visible/`, `comparisons/` and `term-searches/` file and the list of search requests made are equal.
2. An older copy. The scenario runs with `state.json` put back before each run to a copy taken while a batch was pending (captured inside `publish`). A second scenario stops a run on the search allowance after its first result page, lets the next run finish that search, then puts back the copy from the stop. No run throws, and the same things are equal.
3. Today's behavior. The published pages, home page ranking and search requests of the kept run equal a fixture recorded for the same scenario from the code before the files move or `daily.ts` is edited, committed at `test/jobs/daily-news/fixtures/state-not-required.json`.
4. A search in progress, alone. A run stops on the allowance after its first result page and `state.json` is removed: the term is not searched again before its 168 hours end.

**What is not covered.** These are recovered by hand from the bucket's saved versions (owner, 2027-01-01: "we are saving versions so it's all recoverable"):

- A search in progress when `state.json` is lost is not continued: its remaining result pages are not requested, it gets no outcome file, and its term waits its 168 hours.
- A batch part-way through publishing when `state.json` is lost: its remaining pages are not published and its first-shown date is not saved.
- An older `state.json` can hold a queue that a later run dropped before its first result page, when the search allowance ran out. That queue has no outcome file, so it is continued, and its term can be searched again inside its 168 hours.
- The other files the job rewrites in place (the per-page data, the batch checkpoints, `alias.json`, the per-URL, paragraph and `review/` files) can be replaced by an older copy from `workspace:push`, and the next publish of a page then builds it from the older file.

No push rule is added, and the website's `workspace-sync` spec does not change.

### Infrastructure

In the website repository, `local.daily_search_prefix` in `infrastructure/bootstrap-policeconduct/release.tf` changes from `production/daily-search/` to `production/state/com/serpapi/landing-page-search/`. The job's role policy and the `intake_news_configuration` output take that value. `docs/intake-workspace-sync.md` and `infrastructure/bootstrap-policeconduct/EGM.md` state the old prefix and are updated. No website script or spec changes. The apply is run from the website repository's `main` after its pull request merges.

### Order of the two repositories

1. Website repository: the Terraform value and the two documents that state the old prefix; merged and applied.
2. Intake repository: this change, merged.
3. The repository variable `NEWS_PRIVATE_PREFIX` is set from `intake_news_configuration` (issue #112).

The job's schedule stays off throughout, until issue #112's last step sets `NEWS_RELEASE_FUNCTION`.

### Older designs and documents

- **ADR 0046** (`docs/adr/0046-one-write-path-to-the-website-on-plain-postgres.md`, Proposed 2026-11-30). The owner's ruling of 2027-01-01 replaces, for the job: decision 2 ("Nothing in intake writes to the website's bucket…"), decision 3 (the search as acquire and transform), the consequences that remove `storage.ts` and `publication.ts` and end same-day publication, and the rejected alternative "Keep news publishing as a documented exception", which is now what the job is. Decision 1 holds: nothing reaches the database except as envelopes through the mutation chain, and the job writes nothing to the database. Its removal of `sources daily` and the `daily` phase is carried out by this change. Decision 4 is untouched. The ADR gets a dated note saying so.
- **ADR 0045** and the accepted spec **`workspace-state-layout`** say `state/<namespace>/` belongs to a source and is written by the CLI for it. The ADR gets a dated note, and the spec a delta, that `state/com/serpapi/landing-page-search/` belongs to the daily news job, which is not a source. `AGENTS.md` ("a source's state in `state/<namespace>/`") gets the same exception.
- **ADRs 0041, 0043 and 0044** name `com/serpapi/landing-page-search` as a source with its own name matcher, its own IDs and its own cache. Each gets a dated note that it is now a job outside the source contract; the matcher, IDs and cache stay in the job until the import is designed.
- **`discover-officer-news`** (`design.md`, `proposal.md`): its paths change to `jobs/daily-news/`, and its file locations to the table above. The open changes `publish-release-news`, `report-every-left-out-source-record` and `shared-officer-matching` name the old folder and take the new path.
- **`acquire-secrets`** and **`release-page-updates`** (accepted specs) name the deleted command and the old source. This change carries their deltas.
- `.env.example`, `src/cli/README.md`, `src/cli/sources/README.md`, `sources/README.md`, `sources/com/README.md`, `sources/lib/README.md`, `src/cli/import/artifacts/facades/README.md` and the comment at the top of `src/cli/parameter-store-env.ts` name `sources daily` or the old folder; they are updated.

## Limits

- **A new website release still drops the job's news from officer and agency pages.** The job starts each release from what that release's pages show. This stays true until the import is designed and built. The news is not lost: it is in the job's state.
- The home page is rewritten by the job on every run from its saved articles, so it shows recent stories again after the job's first run on a new release.
- A wrong match, once its file is written, stays: the bucket deletes nothing, and the job loads the file on every run. Taking one back is out of scope for now (owner, 2027-01-01).
- Every run lists and reads the release, match, article, first-shown, comparison and term-search files, one `aws` call per file. Their number grows with every day the job runs, and a release's first run writes one first-shown file per officer page and article that release shows.
- The article list is the current release's news plus the articles the job matched. An article only an earlier release showed would be missing, but the database deletes nothing, so a release keeps showing the coverage links earlier releases had. The same holds for a copy or an officer link of an article that only an earlier release showed: today it stays in the list, unused by any page; after, it is not there.
- `workspace:pull` also copies the two old files under `production/daily-search/` into the owner's workspace.

## Left to the builder

Nothing that changes what is built.

## Open, not decided here

- **Recovery when a saved file has an unexpected shape.** The job's error texts and `release-page-updates` say to delete the file. The workspace bucket denies every delete. This is true today and this change does not alter it; the owner has not ruled on it.

## Owner rulings this design follows (2027-01-01)

1. News shows the same morning. Its path into the database through intake is wanted and is a later design. ADR 0046 is replaced on page publishing.
2. The job stays in the intake repository, outside the CLI.
3. The job's data files are written to the intake workspace, in the job's own namespace state.
4. The job may keep `state.json`, but it must not be required: lasting facts go in files written once, every run starts from those files, and `state.json` holds only the run in progress.
5. What can still go wrong is recovered from the bucket's saved versions ("we are saving versions so it's all recoverable"); no push rule.
6. Taking back a wrong match is out of scope for now.
7. For the later import design, recorded here and not built: nothing is deleted from the database, and a coverage link's source ID is its normalized URL, so one link is one record.

## Calls made in writing this up (not owner decisions)

1. The job's folder is `jobs/daily-news/` and its command is `npm run daily-news`.
2. The source folder `sources/com/serpapi/landing-page-search/` is deleted; only the namespace name remains.
3. Every saved key becomes relative to the state folder.
4. The names and contents of the new files (`releases/`, `matches/`, `articles/`, `visible/`, `comparisons/`, `term-searches/`), the first-file-wins rule, the older-copy rule at the start of a run, the order in which the article list is rebuilt, and the storage operation `listKeys`.
5. Reading the owner's "it's all recoverable" as also covering a run that stopped part-way through a batch and a wrong match that cannot be taken back. The first is under "What is not covered"; the owner ruled the second out of scope for now.
6. The two old files under `production/daily-search/` stay where they are.
