## Why

The daily news job is an intake source that uses nothing a source is for, and the news it finds never reaches the database, so a new website release drops it. The owner wants the job mostly independent of intake, and the news in the database (owner, 2027-01-01).

## What Changes

- Move the job out of `sources/` to `jobs/daily-news/` with its own entry point, `npm run daily-news`. It keeps rewriting the live pages the same morning.
- **BREAKING** Remove the `daily` operation from the source contract and delete the `intake sources daily` command.
- The job writes one complete findings file per finished run under `findings/` in its prefix of the intake workspace bucket.
- `com/serpapi/landing-page-search` becomes an ordinary source. Its acquire downloads the newest findings file; its transform produces `CoverageLinks`, `CoverageLinkAgencyPersonnel`, `CoverageHomepageWindows` and `CoverageHomepagePlacements`.
- Add one lookup to the transform's data interface: the agency_personnel row named by officer page path, agency key, start date and title.
- Add one rule to the shared coverage import: a job article whose normalized URL another source already imported attaches to the existing `CoverageLink`.

## Capabilities

### New Capabilities

- `daily-news-findings`: where the job lives, the findings file it writes, and how intake imports that file.

### Modified Capabilities

None. `release-page-updates` (no database IDs in the job's data) stands and also governs the findings file.

## Impact

- Intake sources: `sources/com/serpapi/landing-page-search/` (job files leave; acquire and transform arrive). Shared: `src/cli/intake-source.ts`, `src/cli/source-discovery.ts`, the transform data interface, the coverage resolver (`src/cli/import/artifacts/facades/coverage-resolvers.ts`), new `src/shared/news-findings.ts`. Workflow: `.github/workflows/discover-news.yml`.
- Migrations: none. The four coverage tables and the columns `summary`, `occurrences`, `occurrence_url`, `correction_reason` and the source identity columns exist (`20261114000000_release_news.sql`).
- Data reset: none. Generated types: none. Production migration plan: none.
- Downstream contract: the website needs no change; it already renders from the coverage tables. The website release order gains one step before a build: import the findings.
- Infrastructure: none.
