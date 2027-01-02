## MODIFIED Requirements

### Requirement: A namespace owns its own state folder

`state/<namespace>/` SHALL be the cross-command state folder that a command passed to a source gets, where a namespace is a source ID, `intake`, or the daily news job's `com/serpapi/landing-page-search`. `state/com/serpapi/landing-page-search/` SHALL be the state folder of the daily news job, which is not a source, and no CLI command SHALL write to it.

#### Scenario: A source's phase state

- **WHEN** the transform of `gov/texas/tcole` writes state
- **THEN** it writes under `state/gov/texas/tcole/`

#### Scenario: The daily news job's state

- **WHEN** the daily news job saves a file it keeps between runs
- **THEN** the file is under `state/com/serpapi/landing-page-search/` of the production workspace in the workspace bucket

#### Scenario: A file a person places for the job

- **WHEN** a person puts `domain-ranks.json` in the job's state folder, or sets `correctedSelector` in one of its `urls/<hash>.json` files, directly in the workspace bucket
- **THEN** the job reads it when it next needs it, and no acquire is needed

### Requirement: A manual acquire uses the folder structure of an automated one

Files placed by hand as a source's input SHALL enter the workspace in an acquire folder made by an acquire command, as an automated acquire's files do. No source phase SHALL read input from a folder outside a command folder and `state/`.

#### Scenario: Files placed by hand

- **WHEN** an operator has a set of Irving arrest files in a local folder
- **THEN** `intake data acquire gov/irvingtx/arrests --from-local <folder>` saves them in an acquire folder as one acquire
