## ADDED Requirements

### Requirement: The daily news job runs outside the intake CLI

The daily news job SHALL live in `jobs/daily-news/` and SHALL be run by `npm run daily-news`. It SHALL NOT be an intake source and SHALL NOT read or write the database. The source contract SHALL have no `daily` phase, the `sources` command SHALL have no `daily` subcommand, and no source SHALL exist at `sources/com/serpapi/landing-page-search/`.

#### Scenario: The scheduled run

- **WHEN** the `Landing page search` workflow runs
- **THEN** it runs `npm run daily-news`, and no step runs `npm run cli -- sources daily`

#### Scenario: The job and the database

- **WHEN** the job runs with no database connection setting in its environment
- **THEN** it completes, and no file under `jobs/daily-news/` imports a database client

#### Scenario: Sources are listed

- **WHEN** the CLI discovers sources
- **THEN** `com/serpapi/landing-page-search` is not among them

### Requirement: The job keeps its namespace name

The job SHALL use the namespace `com/serpapi/landing-page-search` on every source ID it saves or publishes, and SHALL take that name from a constant, not from the folder its code is in.

#### Scenario: The job runs from its new folder

- **WHEN** the job loads from `jobs/daily-news/`
- **THEN** it starts without error, and an article it publishes carries the source namespace `com/serpapi/landing-page-search`

### Requirement: The job saves its state in its namespace state folder of the workspace

The job SHALL save every file it keeps between runs below the prefix in `NEWS_PRIVATE_PREFIX`, with every key relative to that prefix, and SHALL write nowhere else in the workspace bucket. The job's role SHALL be allowed to write only below `production/state/com/serpapi/landing-page-search/` (website repository Terraform, checked there).

#### Scenario: The saved state

- **WHEN** a run saves its discovery state
- **THEN** its key is `state.json` below the prefix, which in production is `production/state/com/serpapi/landing-page-search/state.json`

#### Scenario: A release's roster

- **WHEN** the job first runs on release `<id>`
- **THEN** it saves the roster at `builds/<id>/data/roster.json` below the prefix

#### Scenario: A paragraph file

- **WHEN** the job saves the file of a paragraph hash
- **THEN** its key is `<hash>/index.json` below the prefix

#### Scenario: A write outside the state folder

- **WHEN** the job's role writes a key in the workspace bucket outside `production/state/com/serpapi/landing-page-search/`
- **THEN** the write is denied

### Requirement: The job does not depend on state.json

The job SHALL save each match, each first-shown date and each position comparison in its own file, written once, and SHALL save in each search outcome file when its term was searched. Every run SHALL build its matches, first-shown dates, comparisons, term wait times and articles from those files and the release's pages. `state.json` SHALL hold only the release ID, the search queue and the pending batch.

#### Scenario: No state.json

- **WHEN** the job runs several days with `state.json` removed before every run
- **THEN** the pages it publishes, the home page ranking, the comparisons and the searches it requests are the same as when `state.json` is kept

#### Scenario: An older state.json

- **WHEN** `state.json` is put back to an earlier day's copy before a run
- **THEN** no match, first-shown date or comparison is lost, no page is changed by the older pending batch, and no term is searched again within its wait

#### Scenario: A fact already saved

- **WHEN** the job saves a match file whose key exists with different content
- **THEN** the run stops with an error naming the key
