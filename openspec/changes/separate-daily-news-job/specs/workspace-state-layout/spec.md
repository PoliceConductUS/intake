## MODIFIED Requirements

### Requirement: A namespace owns its own state folder

`state/<namespace>/` SHALL be the cross-command state folder that a command passed to a source gets, where a namespace is a source ID, `intake`, or the daily news job's `com/serpapi/landing-page-search`. `state/com/serpapi/landing-page-search/` SHALL be the state folder of the daily news job, which is not a source, and no CLI command SHALL write to it. A person MAY place the job's `domain-ranks.json` and a hand correction in that folder directly.

#### Scenario: A source's phase state

- **WHEN** the transform of `gov/texas/tcole` writes state
- **THEN** it writes under `state/gov/texas/tcole/`

#### Scenario: The daily news job's state

- **WHEN** the daily news job saves a file it keeps between runs
- **THEN** the file is under `state/com/serpapi/landing-page-search/` of the production workspace in the workspace bucket
