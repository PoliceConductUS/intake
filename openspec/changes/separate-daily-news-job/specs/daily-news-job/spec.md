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

The job SHALL run, and SHALL lose no match, article, first-shown date, position comparison or term wait time, when `state.json` is missing or is an older copy, except for a search or a batch that was in progress when it was lost. `state.json` SHALL hold only the release ID, the search queue and the pending batch.

#### Scenario: No state.json

- **WHEN** the job runs a set of days, none of which stops with a search or a batch in progress, with `state.json` removed before every run
- **THEN** the pages it publishes, the home page ranking, the saved matches, first-shown dates and comparisons, and the searches it requests are the same as when `state.json` is kept

#### Scenario: An older state.json

- **WHEN** `state.json` is put back before a run to a copy taken while a batch was pending
- **THEN** the run does not throw, no page changes because of the older batch, and no match, first-shown date or comparison is lost

#### Scenario: A search that did not finish

- **WHEN** a search saved its first result page, its run stopped, and `state.json` is then removed
- **THEN** the term is not searched again before its wait ends

### Requirement: Lasting facts are saved in files written once

The job SHALL save the time it first ran on each release, each match, each matched article, each first-shown date, each position comparison and the time each search's first result page was received in its own file, written once. Every run SHALL build those facts from these files and the release's pages. An existing file SHALL be kept.

#### Scenario: A fact already saved

- **WHEN** a second batch returns another first-shown instant for an officer page and article that already have a first-shown file
- **THEN** the existing file is kept and the run continues
