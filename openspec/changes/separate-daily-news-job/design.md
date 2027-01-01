# Separate the daily news job from the intake CLI

## Words used here

- **The job**: the daily news job, today `sources/com/serpapi/landing-page-search/`, run by `.github/workflows/discover-news.yml`.
- **The job's state**: every file the job keeps between runs, below one prefix of the workspace bucket: `state.json`, one file per article URL, search results, and the roster, page data and aliases of each release. It also holds `domain-ranks.json`, which a person builds and the job only reads.
- **The workspace bucket**: the intake workspace bucket, which the job gets as `NEWS_PRIVATE_BUCKET`. The owner's workspace folder `production` is copied to and from its `production/` folder by the website repository's `npm run workspace:push` and `npm run workspace:pull`.

## Why

The job finds news about officers and writes it into the live pages of the website. It is an intake source run by `intake sources daily`, but it uses none of what a source is for: it has no acquire and no transform, and it never reads or writes the database. The owner's ruling (2027-01-01): too much of it is inside intake, and the job should be mostly independent.

The job's state also sits outside the workspace layout, at `production/daily-search/` in the workspace bucket. The owner's ruling (2027-01-01): the job's data files are written to the intake workspace, in the job's own namespace state, where the CLI will later be able to use them.

The job also keeps one file, `state.json`, that holds facts found nowhere else: which search term led to which article on which page, when news first showed on a page, and the search positions before and after. The owner's ruling (2027-01-01): the job may keep `state.json`, but it must not be required. Every lasting fact goes in its own file that is written once, and `state.json` holds only the run in progress.

## Goals

- The job runs without the intake CLI commands and the source contract.
- The job's state is in the workspace at `state/com/serpapi/landing-page-search/` (ADR 0045), so it is kept with the rest of the workspace and nothing the job finds is lost.
- News still shows on the live pages the same morning the job finds it (owner, 2027-01-01).
- A missing `state.json`, or an older copy of it, loses no lasting fact (owner, 2027-01-01).

## Non-goals

- **No import into the database.** How the CLI turns the job's state into coverage links is a later design (owner, 2027-01-01). This change only puts the state where that design can read it.
- No change to how the job finds, checks, ranks or publishes news. The rules in `discover-officer-news` stand.
- No change to the shape of a saved file other than `state.json` and the search outcome files, and no change to what is searched, matched, ranked or shown.
- No website page or build code change, and no new repository. The job stays in the intake repository (owner, 2027-01-01).
- The open setup items in intake issue #112 (repository variables under Terraform, the Search Console service account, the Bedrock permission, the first manual run) are done after this change.

## What must not happen

- The job reads or writes the database.
- The job's state holds an officer or `agency_personnel` database ID (ruling of 2026-12-22, `release-page-updates`).
- A missing or older `state.json` loses a match, a first-shown date or a position comparison, or makes the job search a term again within its wait.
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

| Test today                                                                                                                                                 | After                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `test/sources/com/serpapi/landing-page-search/*` (seven files)                                                                                             | move to `test/jobs/daily-news/`. The keys `daily.test.ts` pins and the README path `publication.test.ts` asserts change. The `production/daily-search/` prefix stubbed in `storage.test.ts` stays; any prefix passes                       |
| `test/sources/news/daily-integrity.test.ts`                                                                                                                | moves to `test/jobs/daily-news/`; the key prefix it pins changes                                                                                                                                                                           |
| `test/sources/news/daily-secrets.test.ts`                                                                                                                  | moves to `test/jobs/daily-news/`; it pins no key                                                                                                                                                                                           |
| `test/sources/news/baseline.test.ts`                                                                                                                       | stays; it imports nothing from the job                                                                                                                                                                                                     |
| `test/cli/sources/daily-secrets.test.ts`                                                                                                                   | deleted with the `daily` subcommand it tests                                                                                                                                                                                               |
| `test/cli/describe-sources.test.ts`: "includes a marked daily worker and ignores unmarked modules" and "runs the exported daily operation through the CLI" | both deleted with the `daily` phase; "ignores unmarked directories…" in the same file still covers unmarked modules                                                                                                                        |
| new `test/jobs/daily-news/main.test.ts`                                                                                                                    | `main()` passes the Parameter Store values to `dailyDeps`, with `parameter-store-env.js` and `daily.js` mocked as `test/cli/sources/daily-secrets.test.ts` does today; this covers the `acquire-secrets` scenario for `npm run daily-news` |
| new `test/jobs/daily-news/state-not-required.test.ts`                                                                                                      | the two checks under "`state.json` is not required" below                                                                                                                                                                                  |
| new case in `test/cli/describe-sources.test.ts`                                                                                                            | `com/serpapi/landing-page-search` is not among the sources                                                                                                                                                                                 |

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

The code change is one line: in `daily.ts`, `const prefix = newsNamespace + "/"` becomes an empty prefix. `aliases.ts`, `release-pages.ts` and `storage.ts` build only `builds/…` keys and do not change for this. No file's shape changes; a saved file that holds another file's key as a value holds the new key.

`publication.ts` names the README in its recovery error text (`RECOVERY`), and `publication.test.ts` asserts it; both take the new path `jobs/daily-news/README.md`. The moved README is rewritten where it names the old folder, the old keys or `sources daily`.

`storage.ts` keeps working as it does: the bucket from `NEWS_PRIVATE_BUCKET`, the prefix from `NEWS_PRIVATE_PREFIX`, conditional writes. The job never builds a workspace path on a disk.

**The prefix reaches the job through a repository variable.** Terraform sets the prefix the job's role may write below and publishes it in the output `intake_news_configuration`. The workflow reads `vars.NEWS_PRIVATE_PREFIX`, which a person sets from that output (issue #112 puts these variables under Terraform). A variable left at the old value fails closed: the role denies every write.

**Nothing is moved.** The job has not run in production, so no state exists to carry over. `production/daily-search/` holds two files from a website build of 2026-12 (`builds/2c594baf…/data/alias.json` and `dynamic.json`). The job does not look there after this change and starts a release with no alias file, as it does today on a first run. The two files stay where they are; the bucket deletes nothing.

**Files a person places.** `domain-ranks.json` and a hand correction (`correctedSelector` in a `urls/<hash>.json`) are put directly in the bucket at the new keys, with the owner's own AWS access, as today. The accepted requirement "A manual acquire uses the folder structure of an automated one" is about a source's input; the `workspace-state-layout` delta says these two files of the job are placed directly.

### `state.json` is not required

Today `state.json` is the only place five things are kept. Each gets a home of its own, and `state.json` keeps only the run in progress.

| Fact                                                 | Today, only in `state.json` | After                                                                                                                                                             |
| ---------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A search term led to an article on an officer's page | `matches`                   | one file per match, written once: `matches/<hash of term, page path and article key>.json`, holding the term, the page path and the article as published          |
| When an article first showed on a page               | `visible`                   | one file per page and article, written once: `visible/<hash of page path and article key>.json`, holding the instant, or `null` for news a release already showed |
| Search position before and after                     | `comparisons`               | one file per match, written once: `comparisons/<hash of term, page path and article key>.json`                                                                    |
| When a term was last searched                        | `termSearches`              | the search outcome file (`outcomes/<run>/<n>.json`, already written once) gains `searchedAt`                                                                      |
| Every article found so far                           | `articles`                  | read from the release's pages (as the job already does on a new release) and from the match files                                                                 |

**Each file is written when the fact happens**, with the create-only write the job already uses for outcomes (`writeJson(key, value, null)`): the match file before the article is published, the first-shown file when `publish` returns the page's instant, the comparison file when both positions are measured. A second write of the same fact with the same content is not an error; with different content it stops the run, as a conflicting outcome does today.

**Every run starts from those files.** Before it searches, the job lists `matches/`, `visible/`, `comparisons/` and `outcomes/` and builds its matches, first-shown dates, comparisons, term wait times and articles from them and from the release's pages. It does not read them from `state.json`.

**`state.json` holds only the run in progress**: the release ID, the search `queue` and the `pending` batch. Its shape loses `articles`, `matches`, `termSearches`, `visible` and `comparisons`.

- With no `state.json`, the job starts a new queue. Search result pages already saved for that day are read from `searches/`, not requested again.
- With an older `state.json`, the job tells that it is older from the outcome files: the outcome of the queue's current search is already saved. It drops that queue and starts a new one. An older `pending` batch is sent to `publish` again, which applies nothing, because each page records the batches already applied to it (`appliedPublications`) and the batch's checkpoint is complete; the outcome already saved for it is left as it is.
- So a `workspace:push` that uploads the owner's older copy over the job's costs, at most, part of one run repeated. No push rule is added, and the website's `workspace-sync` spec does not change.

**One new storage operation.** `NewsStorage` (`storage.ts`) gains `listKeys(prefix)`, which returns every key below a prefix of the job's state (S3 `ListObjectsV2`). The job's role already has `s3:ListBucket` on its prefix.

**How this is checked.** One test runs the job for several days against the same fake storage two ways: keeping `state.json` between runs, and removing it before every run. The pages published, the home page ranking, the comparisons and the searches requested must be the same both ways. A second test does the same with `state.json` put back to the first day's copy before every run.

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
- A wrong match can be corrected only by hand in the bucket, as today. A match file is written once, so the correction for an already written match is not designed here; it belongs with the import design's correction path.
- Every run lists and reads the match, first-shown, comparison and outcome files. Their number grows with every day the job runs.
- `workspace:pull` also copies the two old files under `production/daily-search/` into the owner's workspace.

## Left to the builder

Nothing that changes what is built.

## Open, not decided here

- **Recovery when a saved file has an unexpected shape.** The job's error texts and `release-page-updates` say to delete the file. The workspace bucket denies every delete. This is true today and this change does not alter it; the owner has not ruled on it.

## Owner rulings this design follows (2027-01-01)

1. News shows the same morning. Its path into the database through intake is wanted and is a later design. ADR 0046 is replaced on page publishing.
2. The job stays in the intake repository, outside the CLI.
3. The job's data files are written to the intake workspace, in the job's own namespace state.
4. The job may keep `state.json`, but it must not be required: lasting facts go in files written once, and `state.json` holds only the run in progress.
5. For the later import design, recorded here and not built: nothing is deleted from the database, and a coverage link's source ID is its normalized URL, so one link is one record.

## Calls made in writing this up (not owner decisions)

1. The job's folder is `jobs/daily-news/` and its command is `npm run daily-news`.
2. The source folder `sources/com/serpapi/landing-page-search/` is deleted; only the namespace name remains.
3. Every saved key becomes relative to the state folder.
4. The names and contents of the new files (`matches/`, `visible/`, `comparisons/`, `searchedAt` in an outcome) and the storage operation `listKeys`.
5. The two old files under `production/daily-search/` stay where they are.
