## ADDED Requirements

### Requirement: The daily news job runs outside the intake CLI

The daily news job SHALL live in `jobs/daily-news/` and SHALL be run by `npm run daily-news`. It SHALL NOT be an intake source and SHALL NOT read or write the database. The source contract SHALL have no `daily` operation, the `sources` command SHALL have no `daily` subcommand, and no source SHALL exist at `sources/com/serpapi/landing-page-search/`.

#### Scenario: The scheduled run

- **WHEN** the `Landing page search` workflow runs
- **THEN** it runs `npm run daily-news`, and no step runs `npm run cli -- sources daily`

#### Scenario: Sources are listed

- **WHEN** the CLI discovers sources
- **THEN** `com/serpapi/landing-page-search` is not among them

### Requirement: The job keeps its namespace name

The job SHALL use the namespace `com/serpapi/landing-page-search` on every source ID it saves or publishes, and SHALL take that name from a constant, not from the folder its code is in.

#### Scenario: The job runs from its new folder

- **WHEN** the job loads from `jobs/daily-news/`
- **THEN** it starts without error, and an article it publishes carries the source namespace `com/serpapi/landing-page-search`

### Requirement: The job saves its state in its namespace state folder of the workspace

The job SHALL save every file it keeps between runs below the prefix in `NEWS_PRIVATE_PREFIX`, with every key relative to that prefix, and SHALL write nowhere else in the workspace bucket. The website repository's Terraform SHALL set that prefix to `production/state/com/serpapi/landing-page-search/`.

#### Scenario: The saved state

- **WHEN** a run saves its discovery state
- **THEN** the file is `production/state/com/serpapi/landing-page-search/state.json` in the workspace bucket

#### Scenario: A release's roster

- **WHEN** the job first runs on release `<id>`
- **THEN** it saves the roster at `production/state/com/serpapi/landing-page-search/builds/<id>/data/roster.json`

#### Scenario: A paragraph file

- **WHEN** the job saves the file of a paragraph hash
- **THEN** its key is `paragraphs/<hash>/index.json` below the prefix

#### Scenario: A write outside the state folder

- **WHEN** the job's role writes a key in the workspace bucket outside `production/state/com/serpapi/landing-page-search/`
- **THEN** the write is denied

### Requirement: Only the job writes the job's state in the workspace bucket

`workspace:push` SHALL NOT upload any file below `state/com/serpapi/landing-page-search/`. `workspace:pull` SHALL download those files.

#### Scenario: A push with an older local copy

- **WHEN** the owner's workspace holds a `state/com/serpapi/landing-page-search/state.json` older than the bucket's and `workspace:push` runs
- **THEN** the bucket's file is unchanged

#### Scenario: A pull

- **WHEN** `workspace:pull` runs after the job has saved its state
- **THEN** the owner's workspace holds the job's files at `state/com/serpapi/landing-page-search/`
