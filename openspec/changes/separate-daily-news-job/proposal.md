## Why

The daily news job is an intake source that uses nothing a source is for, and the news it finds never reaches the database, so a new website release drops it. The owner wants the job mostly independent of intake, the news in the database, and the news still on the live pages the same morning (owner, 2027-01-01).

## What Changes

- Move the job out of `sources/` to `jobs/daily-news/` with its own entry point, `npm run daily-news`. It keeps rewriting the live pages the same morning.
- **BREAKING** Remove the `daily` operation from the source contract and delete the `intake sources daily` command.
- The job writes one complete results file, `results/latest.json`, in its prefix of the intake workspace bucket after each run's final page publish.
- `com/serpapi/landing-page-search` becomes an ordinary source. Its acquire downloads the results file; its transform produces `CoverageLinks`, `CoverageLinkAgencyPersonnel`, `CoverageHomepageWindows` and `CoverageHomepagePlacements`.
- Add one function to the transform's data interface: the agency_personnel row named by officer page path, agency key, start date and title, saved under the officer link's source ID so the link never moves.
- A `CoverageLink` with a source namespace gets its normalized URL source ID as its ID, as coverage without a source namespace already does, so one URL is one record across sources (owner, 2027-01-01).
- ADR 0046's ban on page publishing is replaced for the job by the owner's ruling of 2027-01-01.

## Capabilities

### New Capabilities

- `daily-news-import`: where the job lives, the results file it writes, and how intake imports that file.

### Modified Capabilities

- `acquire-secrets`: the job's command is `npm run daily-news`, not `sources daily`.
- `release-page-updates`: the rule against database IDs names the job in `jobs/daily-news/` and covers the results file.

## Impact

- The job: new `jobs/daily-news/` (the moved files, `main.ts`, `README.md`), tests in `test/jobs/daily-news/`, `package.json` (the `daily-news` script), `tsconfig.json` (`include`).
- Intake sources: `sources/com/serpapi/landing-page-search/intake.source.ts` (acquire and transform replace `daily`).
- Shared: new `src/shared/news-results.ts`; `src/cli/intake-source.ts`, `src/cli/source-discovery.ts`, `src/cli/sources/index.ts` (the `daily` operation and subcommand removed); the transform data interface (`src/cli/transform/source-transform.ts`) and its implementation (one new function). `coverageLinkIdResolver` in `src/cli/import/artifacts/facades/coverage-resolvers.ts` (the branch for a record with a source namespace; no existing record uses it).
- Tests and documents that name `sources daily`: `test/cli/sources/daily-secrets.test.ts`, `.env.example`, `src/cli/README.md`, `src/cli/sources/README.md`, the comment in `src/cli/parameter-store-env.ts`, `docs/adr/0046-one-write-path-to-the-website-on-plain-postgres.md` (a dated note), `openspec/changes/discover-officer-news/` (paths and the re-pin scenario).
- Workflow: `.github/workflows/discover-news.yml`.
- Migrations: none. The four coverage tables and the columns `summary`, `occurrences`, `occurrence_url` and the source identity columns exist (`20261114000000_release_news.sql`).
- Data reset: none needed. Generated types: none. Production migration plan: none.
- Downstream contract: no website code change; the website already renders from the coverage tables. The website release order gains one step before a build: import the results. The website's `publish-release-news` documents get a pointer to this change.
- Infrastructure: none.
