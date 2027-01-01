## Why

The daily news job is an intake source that uses nothing a source is for, and its saved files sit outside the workspace layout. The owner wants the job mostly independent of intake and its data files written to the intake workspace, in the job's own namespace state (owner, 2027-01-01).

## What Changes

- Move the job out of `sources/` to `jobs/daily-news/` with its own entry point, `npm run daily-news`. It keeps rewriting the live pages the same morning. The source folder `sources/com/serpapi/landing-page-search/` is deleted.
- **BREAKING** Take the `daily` operation out of the source contract and delete the `intake sources daily` command.
- The job saves its state at `state/com/serpapi/landing-page-search/` of the `production` workspace in the workspace bucket, with every key relative to that folder.
- In the website repository: the job's bucket prefix changes in Terraform, and `workspace:push` leaves out the job's state folder.
- ADR 0046's ban on page publishing is replaced for the job by the owner's ruling of 2027-01-01.
- Importing the job's state into the database is not part of this change. It is a later design.

## Capabilities

### New Capabilities

- `daily-news-job`: where the job lives, how it is run, and where it saves its state.

### Modified Capabilities

- `acquire-secrets`: the job's command is `npm run daily-news`, not `sources daily`.
- `release-page-updates`: the rule against database IDs names the job in `jobs/daily-news/`.

## Impact

- The job: new `jobs/daily-news/` (the moved files and `main.ts`), tests in `test/jobs/daily-news/`, `package.json` (the `daily-news` script), `tsconfig.json` (`include`). The key layout changes in `daily.ts`, `aliases.ts`, `release-pages.ts` and `storage.ts`.
- Intake sources: `sources/com/serpapi/landing-page-search/` is deleted.
- Shared: `src/cli/intake-source.ts`, `src/cli/source-discovery.ts`, `src/cli/sources/index.ts` (the `daily` operation and subcommand taken out). No import code changes.
- Tests and documents that name `sources daily` or the old folder: `test/cli/sources/daily-secrets.test.ts`, `test/sources/news/`, `.env.example`, `src/cli/README.md`, `src/cli/sources/README.md`, the comment in `src/cli/parameter-store-env.ts`, ADRs 0041, 0043, 0045 and 0046 (a dated note each), `openspec/changes/discover-officer-news/`.
- Workflow: `.github/workflows/discover-news.yml`.
- Migrations: none. Data reset: none. Generated types: none. Production migration plan: none.
- Downstream contract (website repository): `local.daily_search_prefix` in `infrastructure/bootstrap-policeconduct/release.tf`, one Terraform apply, and `scripts/intake-workspace-sync.mjs` with its test. No website page or build code changes.
