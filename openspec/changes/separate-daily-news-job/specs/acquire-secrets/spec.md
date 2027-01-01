## MODIFIED Requirements

### Requirement: API keys come from Parameter Store

The `data acquire`, `data generate`, `data update`, `data reset` and requests commands, and the daily news job (`npm run daily-news`), SHALL take `ANTHROPIC_API_KEY`, `CLEARING_HOUSE_API_TOKEN`, `COURTLISTENER_API_TOKEN`, `NEWS_INFERENCE_API_KEY`, `RESEND_API_KEY`, `RESEND_API_KEY_FULL_ACCESS`, `SEARCH_CONSOLE_CREDENTIALS`, `SERPAPI_KEY` and `YOUTUBE_API_KEY` from AWS Systems Manager Parameter Store, reading the SecureString parameter `/policeconduct/secrets/<NAME>` with decryption.

#### Scenario: A source reads its token

- **WHEN** a source reads `COURTLISTENER_API_TOKEN` from the environment it is given
- **THEN** it receives the value stored in `/policeconduct/secrets/COURTLISTENER_API_TOKEN`

#### Scenario: Generate makes a model call

- **WHEN** `data generate`, `data update` or `data reset` makes its first model call
- **THEN** it uses the value stored in `/policeconduct/secrets/ANTHROPIC_API_KEY`

#### Scenario: The requests command reads its keys

- **WHEN** `requests sync` runs
- **THEN** it uses the values stored in `/policeconduct/secrets/RESEND_API_KEY_FULL_ACCESS` and `/policeconduct/secrets/ANTHROPIC_API_KEY`

#### Scenario: The daily news discovery searches

- **WHEN** `npm run daily-news` runs
- **THEN** it uses the values stored in `/policeconduct/secrets/SERPAPI_KEY`, `/policeconduct/secrets/SEARCH_CONSOLE_CREDENTIALS` (parsed as JSON) and `/policeconduct/secrets/NEWS_INFERENCE_API_KEY`, and the scheduled workflow passes none of the three

#### Scenario: A stale local value exists

- **WHEN** the process environment also holds a value for the key
- **THEN** the command uses the stored value, not the local one
