## MODIFIED Requirements

### Requirement: Landing page search keeps no database IDs

The daily news job (`jobs/daily-news/`) SHALL key an officer by the path of their page and an agency_personnel row by the officer page path, agency key (the agency path, or `name:<agency name>` for an agency with no page), and the start date and title the page shows for the row (owner, 2026-12-22). `roster.json`, `state.json` and `results/latest.json` SHALL hold no officer or agency_personnel database ID, and the news it publishes SHALL carry no `data-agency-assignment-id` (owner, 2026-12-22).

#### Scenario: Roster read from a release

- **WHEN** the job reads a release's officer pages
- **THEN** the saved `roster.json` keys each officer by page path and each agency_personnel row by officer page path, agency key, start date and title, and holds none of the pages' `/Personnel/` identifiers or `data-agency-assignment-id` values

#### Scenario: Two rows at one agency

- **WHEN** one officer page lists two agency_personnel rows at one agency with different start dates, or one start date and different titles
- **THEN** each row gets its own key

#### Scenario: Two rows that share agency, start date and title

- **WHEN** one officer page lists two agency_personnel rows with one agency, start date and title
- **THEN** the job throws `<path> lists two agency_personnel rows with one agency, start date and title: <agency name>, <start date or no start date>, <title>` and saves nothing

#### Scenario: Published news

- **WHEN** the job publishes news on a page
- **THEN** no officer in it carries `data-agency-assignment-id`, and each officer carries `data-agency-key`, `data-start-date` and `data-title`: the officer's row's agency key (the agency path, or `name:<agency name>` for an agency with no page), start date and title as the profile page shows them

#### Scenario: Saved state of the old shape

- **WHEN** `roster.json`, `state.json`, saved page data or a publication checkpoint holds an agency_personnel database ID
- **THEN** the run stops, naming the file and the field, and the error says to delete the file; for `state.json` it names what deleting drops and says to confirm the pending batch is empty or finish it first

#### Scenario: Page this source published

- **WHEN** the job reads a page whose news it published, where an officer has a page link and no `data-agency-assignment-id`
- **THEN** the officer's page path, `data-agency-key`, `data-start-date` and `data-title` make the key of their agency_personnel row, including at an agency with no page; an officer missing any of them, or whose values name no row, stops the read

#### Scenario: The results file

- **WHEN** the job writes `results/latest.json`
- **THEN** each officer link in it is keyed by officer page path, agency key, start date and title, and the file holds no `/Personnel/` identifier and no `data-agency-assignment-id` value
