## Why

The daily news job is an intake source that uses nothing a source is for, and its saved files sit outside the workspace layout. The owner wants the job mostly independent of intake and its data files written to the intake workspace, in the job's own namespace state (owner, 2027-01-01).

## What Changes

- Move the job out of `sources/` to `jobs/daily-news/` with its own entry point, `npm run daily-news`. It keeps rewriting the live pages the same morning. The source folder `sources/com/serpapi/landing-page-search/` is deleted.
- **BREAKING** Take the `daily` phase out of the source contract and delete the `intake sources daily` command.
- The job saves its state at `state/com/serpapi/landing-page-search/` of the `production` workspace in the workspace bucket, with every key relative to that folder.
- The job no longer depends on `state.json`: each match, article, first-shown date, position comparison and search time is saved in its own file, written once; every run starts from those files; `state.json` holds only the run in progress (owner, 2027-01-01).
- In the website repository: the job's bucket prefix changes in Terraform.
- ADR 0046's ban on page publishing, and its plan to make the search an acquire and transform, are replaced for the job by the owner's ruling of 2027-01-01.
- Importing the job's state into the database is not part of this change. It is a later design.

## Capabilities

### New Capabilities

- `daily-news-job`: where the job lives, how it is run, where it saves its state, and that `state.json` is not required.

### Modified Capabilities

- `acquire-secrets`: the job's command is `npm run daily-news`, not `sources daily`.
- `release-page-updates`: the rule against database IDs names the job in `jobs/daily-news/`.
- `workspace-state-layout`: the state folder `state/com/serpapi/landing-page-search/` belongs to the daily news job, which is not a source. The manual-acquire requirement is about a source's input.

## Impact

- The job: new `jobs/daily-news/` (the moved files and `main.ts`), tests in `test/jobs/daily-news/`, `package.json` (the `daily-news` script), `tsconfig.json` (`include`). Saved keys change in `daily.ts` only, which also gets the write-once files and the start from them; `storage.ts` gets `listKeys`; `aliases.ts` gets the namespace constant; `publication.ts` and the moved `README.md` name the new README path and keys.
- Intake sources: `sources/com/serpapi/` is deleted.
- Shared: `src/cli/intake-source.ts`, `src/cli/source-discovery.ts`, `src/cli/sources/index.ts` (the `daily` phase and subcommand taken out). No file under `src/cli/import/` changes.
- Tests: `test/cli/sources/daily-secrets.test.ts` and the two `daily` cases of `test/cli/describe-sources.test.ts` are deleted; the seven files of `test/sources/com/serpapi/landing-page-search/` move to `test/jobs/daily-news/`; `test/sources/news/daily-integrity.test.ts` and `daily-secrets.test.ts` move to `test/jobs/daily-news/`; new `test/jobs/daily-news/main.test.ts` and `state-not-required.test.ts`. New cases in `storage.test.ts` (`listKeys`) and `test/cli/describe-sources.test.ts`.
- Documents that name `sources daily` or the old folder: `.env.example`, `AGENTS.md`, the READMEs in `src/cli/`, `src/cli/sources/`, `sources/`, `sources/com/`, `sources/lib/` and `src/cli/import/artifacts/facades/`, the comment in `src/cli/parameter-store-env.ts`, ADRs 0041, 0043, 0044, 0045 and 0046 (a dated note each), and the open changes `discover-officer-news`, `publish-release-news`, `report-every-left-out-source-record` and `shared-officer-matching`.
- Workflow: `.github/workflows/discover-news.yml`.
- Migrations: none. Data reset: none. Generated types: none. Production migration plan: none.
- Downstream contract (website repository): `local.daily_search_prefix` in `infrastructure/bootstrap-policeconduct/release.tf`, one Terraform apply, and the two documents that state the old prefix. No website script, spec, page or build code changes.
