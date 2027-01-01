## MODIFIED Requirements

### Requirement: A namespace owns its own state folder

`state/<namespace>/` SHALL be the cross-command state folder that a command passed to a source gets, where a namespace is a source ID or `intake`. One namespace is not a source: `state/com/serpapi/landing-page-search/` SHALL be the state folder of the daily news job, and no CLI command SHALL write to it.

#### Scenario: A source's phase state

- **WHEN** the transform of `gov/texas/tcole` writes state
- **THEN** it writes under `state/gov/texas/tcole/`

#### Scenario: The daily news job's state

- **WHEN** the daily news job saves a file it keeps between runs
- **THEN** the file is under `state/com/serpapi/landing-page-search/` of the production workspace in the workspace bucket
