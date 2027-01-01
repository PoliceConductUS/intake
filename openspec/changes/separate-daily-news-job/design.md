# Separate the daily news job from the intake CLI

## Words used here

- **The job**: the daily news job, today `sources/com/serpapi/landing-page-search/`, run by `.github/workflows/discover-news.yml`.
- **The job's state**: every file the job saves between runs: `state.json`, the saved articles and copies, search results, the per-release roster, page data and aliases.
- **The workspace bucket**: the intake workspace bucket. The owner's workspace folder `production` is copied to and from its `production/` folder by the website repository's `npm run workspace:push` and `npm run workspace:pull`.

## Why

The job finds news about officers and writes it into the live pages of the website. It is an intake source run by `intake sources daily`, but it uses none of what a source is for: it has no acquire and no transform, and it never reads or writes the database. The owner's ruling (2027-01-01): too much of it is inside intake, and the job should be mostly independent.

The job's state also sits outside the workspace layout, at `production/daily-search/` in the workspace bucket. The owner's ruling (2027-01-01): the job's data files are written to the intake workspace, in the job's own namespace state, where the CLI will later be able to use them.

## Goals

- The job runs without the intake CLI commands and the source contract.
- The job's state is in the workspace at `state/com/serpapi/landing-page-search/` (ADR 0045), so it is kept with the rest of the workspace and nothing the job finds is lost.
- News still shows on the live pages the same morning the job finds it (owner, 2027-01-01).

## Non-goals

- **No import into the database.** How the CLI turns the job's state into coverage links is a later design (owner, 2027-01-01). This change only puts the state where that design can read it.
- No change to how the job finds, checks, ranks or publishes news. The rules in `discover-officer-news` stand.
- No change to the shape of any saved file.
- No website code change, and no new repository. The job stays in the intake repository (owner, 2027-01-01).
- The open setup items in intake issue #112 (repository variables under Terraform, the Search Console service account, the Bedrock permission, the first manual run) follow this change.

## What must not happen

- The job reads or writes the database.
- The job's state holds a database ID (ruling of 2026-12-22, `release-page-updates`).
- A `workspace:push` from the owner's computer replaces the job's newer state with an older copy.
- The CLI, or anything else, writes into the job's state.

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

The job's files move from `sources/com/serpapi/landing-page-search/` to `jobs/daily-news/`: `daily.ts`, `publication.ts`, `release-pages.ts`, `storage.ts`, `providers.ts`, `discovery.ts`, `aliases.ts`, `article-http.ts` and `README.md`. A new `jobs/daily-news/main.ts` is the entry point. The folder `sources/com/serpapi/landing-page-search/` is deleted; no source of that name remains.

`npm run daily-news` runs `main.ts`. It reads the three secrets (`SERPAPI_KEY`, `SEARCH_CONSOLE_CREDENTIALS`, `NEWS_INFERENCE_API_KEY`) from Parameter Store with the existing reader in `src/cli/parameter-store-env.ts`, builds the dependencies (`dailyDeps`) and calls `runDaily`. `.github/workflows/discover-news.yml` runs `npm run daily-news` in place of `npm run cli -- sources daily com/serpapi/landing-page-search`. Its schedule, concurrency group and environment variables do not change.

The `daily` operation leaves the source contract, as ADR 0044 already says: it is taken out of `IntakeSource` (`src/cli/intake-source.ts`) and out of source discovery (`src/cli/source-discovery.ts`), and the `daily` subcommand of `sources` (`src/cli/sources/index.ts`) is deleted. No other source uses it.

The job keeps importing the shared files where they are: `sources/lib/news.ts`, `sources/lib/news-inference.ts`, `sources/lib/news-ranks.ts`, `src/shared/release-news.ts`, `normalizeCoverageUrl` in `src/cli/import/artifacts/facades/coverage-resolvers.ts`, `src/shared/zod-problems.ts` and `src/cli/parameter-store-env.ts`.

The job's tests move from `test/sources/com/serpapi/landing-page-search/` to `test/jobs/daily-news/`. `tsconfig.json` `include` gains `jobs/**/*.ts`.

### The namespace name

The job keeps the namespace `com/serpapi/landing-page-search`. It is the source namespace on every source ID the job has published in pages, and it names the job's state folder.

`aliases.ts` takes that name from its folder under `sources/` (`moduleSourceNamespace`), which throws for a folder outside `sources/`. It becomes a constant in `jobs/daily-news/aliases.ts`.

### The job's state in the workspace

`NEWS_PRIVATE_PREFIX` becomes `production/state/com/serpapi/landing-page-search/`, and every key the job saves is relative to it. Today some keys begin with the namespace and some with `builds/`; after this change:

| Today, below `production/daily-search/`                                             | After, below `production/state/com/serpapi/landing-page-search/`           |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `com/serpapi/landing-page-search/state.json`                                        | `state.json`                                                               |
| `com/serpapi/landing-page-search/domain-ranks.json`                                 | `domain-ranks.json`                                                        |
| `com/serpapi/landing-page-search/urls/<hash>.json`                                  | `urls/<hash>.json`                                                         |
| `com/serpapi/landing-page-search/<paragraph hash>/index.json`                       | `paragraphs/<paragraph hash>/index.json`                                   |
| `com/serpapi/landing-page-search/searches/…`, `outcomes/…`, `batches/…`, `review/…` | `searches/…`, `outcomes/…`, `batches/…`, `review/…`                        |
| `builds/<release>/data/roster.json`, `alias.json`, `<page path>index.json`          | `builds/<release>/data/roster.json`, `alias.json`, `<page path>index.json` |

The paragraph files get the folder `paragraphs/` so that a hash cannot be taken for another folder of the state. Nothing else about a key or a file changes.

`storage.ts` keeps working as it does: the bucket from `NEWS_PRIVATE_BUCKET`, the prefix from `NEWS_PRIVATE_PREFIX`, conditional writes. The job never builds a path on a disk.

**Nothing is moved.** The job has not run in production, so no state exists to carry over. `production/daily-search/` holds two files from a website build of 2026-12 (`builds/2c594baf…/data/alias.json` and `dynamic.json`) that the job does not read. They stay where they are; the bucket deletes nothing.

### Keeping the owner's copy from replacing the job's state

`workspace:pull` brings the job's state to the owner's computer at `$INTAKE_WORKSPACE/state/com/serpapi/landing-page-search/`. `workspace:push` uploads every local file whose size differs from the bucket's. After the job's next run, the owner's copy of `state.json` is older and a different size, so a push would put the old file over the new one and the job would continue from old state.

The job is therefore the only writer of its state in the bucket: the upload in the website repository's `scripts/intake-workspace-sync.mjs` leaves out `state/com/serpapi/landing-page-search/`. The download does not. That script takes the folder to leave out from the same Terraform value that gives the job its prefix, so the name is written once.

### Infrastructure

In the website repository, `local.daily_search_prefix` in `infrastructure/bootstrap-policeconduct/release.tf` changes from `production/daily-search/` to `production/state/com/serpapi/landing-page-search/`. The job's role policy and the `intake_news_configuration` output follow from that value. Nothing else changes. The apply is run from the website repository's `main` after its pull request merges.

### Order of the two repositories

1. Website repository: the Terraform value and the push rule, merged and applied.
2. Intake repository: this change, merged.

The job's schedule is off in both orders until issue #112's last step sets `NEWS_RELEASE_FUNCTION`.

### Older designs and documents

- **ADR 0046** (`docs/adr/0046-one-write-path-to-the-website-on-plain-postgres.md`, Proposed 2026-11-30). The owner's ruling of 2027-01-01 replaces its decision 2 for the job ("Nothing in intake writes to the website's bucket…"), its decision 3 (the search as acquire and transform) and its first two consequences (dropping `storage.ts` and `publication.ts`; losing same-day publication). Decision 1 holds: nothing reaches the database except as envelopes through the mutation chain, and the job writes nothing to the database. Decision 4 is untouched. The ADR gets a dated note saying so.
- **ADR 0045**: its table says a namespace's state is written by the CLI for that source. It gets a dated note that `state/com/serpapi/landing-page-search/` is written by the job.
- **ADRs 0041 and 0043** name `com/serpapi/landing-page-search` as a source with its own name matcher and its own IDs. Each gets a dated note that it is now a job outside the source contract and keeps both in its own state until the import is designed.
- **`discover-officer-news`**: its paths change to `jobs/daily-news/`, and its file locations to the table above.
- **`acquire-secrets`** and **`release-page-updates`** (accepted specs) name the deleted command and the old source. This change carries their deltas.
- `.env.example`, `src/cli/README.md`, `src/cli/sources/README.md` and the comment at the top of `src/cli/parameter-store-env.ts` name `sources daily`; they are updated. `test/cli/sources/daily-secrets.test.ts` and `test/sources/news/daily-secrets.test.ts` follow the new entry point.

## Limits

- **A new website release still drops the job's news from officer and agency pages.** The job starts each release from what that release's pages show. This stays true until the import is designed and built. The news is not lost: it is in the job's state.
- The home page is rewritten by the job on every run from its saved articles, so it shows recent stories again after the job's first run on a new release.
- A wrong match can be corrected only by editing the job's state by hand, as today.

## Left to the builder

- Whether `main.ts` reuses `dailyDeps` as it is.
- How `scripts/intake-workspace-sync.mjs` reads the folder to leave out (it already reads Terraform outputs for the bucket name).

## Owner rulings this design follows (2027-01-01)

1. News shows the same morning. Its path into the database through intake is wanted and is a later design. ADR 0046 is replaced on page publishing.
2. The job stays in the intake repository, outside the CLI.
3. The job's data files are written to the intake workspace, in the job's own namespace state.
4. Nothing is deleted from the database. A coverage link's source ID is its normalized URL, so one link is one record. Both bind the later import design and are recorded here for it.

## Calls made in writing this up (not owner decisions)

1. The job's folder is `jobs/daily-news/` and its command is `npm run daily-news`.
2. The source folder `sources/com/serpapi/landing-page-search/` is deleted; only the namespace name remains.
3. Every saved key becomes relative to the state folder, and the paragraph files get a `paragraphs/` folder.
4. `workspace:push` leaves out the job's state folder, so the owner's older copy cannot replace the job's.
5. The two old files under `production/daily-search/` stay where they are.
