## ADDED Requirements

### Requirement: Read officers, agency_personnel rows and news from the pages

Daily SHALL read officer names, profile paths, agencies, states, agency_personnel rows and shown news from the release's own pages. It SHALL save the result in `builds/<release-id>/data/roster.json` and read that file in later runs of the release. It SHALL read no file the website build wrote for this purpose.

#### Scenario: The first run on a release

- **WHEN** `builds/<release-id>/data/roster.json` does not exist
- **THEN** Daily reads every officer page and the homepage, and saves the file

#### Scenario: A later run on the release

- **WHEN** the file exists
- **THEN** Daily reads it and no officer page

#### Scenario: An officer has several agency_personnel rows

- **WHEN** an officer page with several agency_personnel rows shows an article
- **THEN** Daily links the article to each agency_personnel row whose ID the news item carries

#### Scenario: A news item has no usable agency_personnel row ID

- **WHEN** a news item names an officer without an agency_personnel row ID, or an agency_personnel row that no officer page of the release lists
- **THEN** the run stops and saves no roster

#### Scenario: An agency has no page

- **WHEN** an officer has an agency_personnel row at an agency without a page
- **THEN** the search names that agency without a state

#### Scenario: A page shows news only about an officer without a page

- **WHEN** Daily first updates a page that shows an article naming only officers without a page
- **THEN** the update stops, names the page and the article, and leaves the page as it is

### Requirement: Limit news discovery to the past seven days

The daily Action SHALL request past-week results. To qualify, a new or cached story SHALL have a source publication date within the search date and six preceding calendar dates in `America/Chicago`. For multiple copies, discovery SHALL check the preferred source’s publication date.

#### Scenario: An old cached result precedes a current article

- **WHEN** a November 14 search returns a cached November 7 story updated today, then a qualifying story published November 8
- **THEN** discovery skips the November 7 story and accepts the November 8 story

#### Scenario: An older story is republished this week

- **WHEN** a copy published yesterday matches a story whose preferred source published last month
- **THEN** discovery continues searching for a current story

### Requirement: Select a dated article and preserve the evidence for each officer

Articles SHALL count as copies at 30% or greater overlap of distinct normalized main-body paragraphs, measured against the smaller set. An officer’s page SHALL link to a copy that supports that association. An undated occurrence SHALL remain evidence only until a source publication date is available.

#### Scenario: Three of ten paragraphs match

- **WHEN** exactly three of the smaller article’s ten distinct paragraphs match
- **THEN** the occurrence enters preferred-copy processing

#### Scenario: A copy matches two articles

- **WHEN** a copy overlaps two established article IDs by 30% or more
- **THEN** both articles are kept and the ambiguity is flagged

#### Scenario: Evidence exists only in a nonpreferred copy

- **WHEN** the preferred copy omits the passage supporting an officer’s association
- **THEN** the officer’s page links to the supporting occurrence

#### Scenario: Corrected extraction removes the last support

- **WHEN** a corrected extraction removes the last passage supporting a published association
- **THEN** the association is flagged for manual correction

#### Scenario: The first relevant result has no source date

- **WHEN** a result supports the officer association but lacks a source publication date
- **THEN** retain its evidence and continue the search for a dated qualifying result

#### Scenario: Rerun the news name check on saved evidence

- **WHEN** identifying the target in an article body
- **THEN** generate one distinct list of exact name variants from that personnel record, longest first, and compare case-insensitively within individual paragraphs
- **AND** record the roster fields, variations checked and matching paragraph hashes privately so the name check can be rerun on saved evidence when the variations change
- **AND** an agency name or a matching traffic query alone cannot support a personnel link

#### Scenario: An article has no readable body

- **WHEN** a result has no accessible body or previously saved readable copy
- **THEN** skip it and continue to the next ranked result within the search limits

#### Scenario: An already recorded article is the first qualifying result

- **WHEN** the saved article body supports the association for the landing page and the story’s publication date falls within the search window
- **THEN** the Action links the article to that page, updates its URL and paragraph match data as needed, and ends that targeted search

#### Scenario: The inference provider changes

- **WHEN** the inference service URL, model and key in the configuration name another provider, including a local one
- **THEN** Daily uses that provider without a code change

### Requirement: Discover news from individual personnel profiles

The daily Intake Action SHALL read all available query and landing-page rows for the latest seven finalized reporting days before ranking pairs. It SHALL keep exact paths to individual profiles in the release snapshot, search in descending impression order using the reported term and the profile’s associated agencies, and link the first qualifying article to that profile. The article SHALL name and concern that officer at an associated agency.

#### Scenario: A later results page contains the highest-impression profile pair

- **WHEN** the first results page includes a profile pair with 100 impressions and a later page contains an eligible pair with 900 impressions and fewer clicks
- **THEN** the Action finishes reading the available pages before issuing its first article search
- **AND** it searches the 900-impression pair ahead of the 100-impression pair

#### Scenario: Discovery and homepage ranking use different metrics

- **WHEN** one profile’s pair has 900 impressions and 5 clicks and a different profile’s pair has 100 impressions and 40 clicks over the same seven days
- **THEN** the daily Action searches the 900-impression pair first
- **AND** if each pair matches a different article and those are their only matches, the entry for the profile with 40 clicks ranks above the entry for the profile with 5 clicks on the homepage

#### Scenario: The same query appears for a profile and other pages

- **WHEN** a query has rows for an individual personnel profile, the personnel directory (`/personnel/`), a state page (`/tx/`) and an agency page
- **THEN** only the profile row enters the daily search queue, regardless of the impressions on the other rows
- **AND** only the profile row’s clicks contribute to homepage ranking when that pair matches an article

### Requirement: Limit daily SerpApi discovery to the top eligible terms

Daily SHALL search SerpApi’s past-week Google All organic results for up to five distinct eligible terms per Chicago day, using each term’s highest-ranked personnel pair. It SHALL persist the first successful page’s timestamp privately across runs and releases, including empty results, and wait 168 hours before searching that term again. Homepage ranking SHALL use all eligible traffic and saved matches.

#### Scenario: The highest-ranked term is still within its seven-day wait

- **WHEN** a term searched yesterday ranks first by impressions and six other distinct terms are eligible
- **THEN** the Action skips the recent term and searches the five highest-ranked eligible terms while the SerpApi account reports a free plan with searches left

#### Scenario: An empty search becomes eligible exactly seven days later

- **WHEN** a term returned zero results at 13:00 UTC on November 14
- **THEN** it is ineligible until 13:00 UTC on November 21, including after a release change

#### Scenario: Pagination and reruns share the daily limit

- **WHEN** the Action has searched four distinct terms today and resumes the fourth term on its next results page
- **THEN** the additional page consumes provider allowance for the existing search and leaves one term slot for the day
- **AND** once five distinct terms have been searched, another run that day starts no further searches

#### Scenario: A search term leads to two different profiles

- **WHEN** Search Console reports the same term for two individual personnel profiles
- **THEN** the higher-ranked pair supplies the profile for one query using the quoted original term, a required group of quoted roster-name alternatives, and the quoted agency name and stored agency state
- **AND** the other pair retains its own traffic counts and requires supporting article evidence for a match

#### Scenario: An officer has multiple agency assignments

- **WHEN** the selected profile has more than one distinct agency name and state pair
- **THEN** append the distinct quoted agency names and their respective states as grouped OR alternatives to the original term in a single Google All query

### Requirement: Compare query and profile position after coverage is added

For each matched query and individual profile, Intake SHALL use the time coverage became visible on the profile to compare Search Console average position across seven complete reporting days before and seven complete reporting days after publication, excluding the publication day. A comparison requires a reported position for the pair in both periods.

#### Scenario: The same profile appears for two queries

- **WHEN** coverage is added to a profile and Search Console reports average position for both queries before and after publication
- **THEN** each query’s before and after values are paired with that same profile and their reporting dates
- **AND** discovery remains ordered by impressions and homepage articles by combined seven-day clicks

### Requirement: Rank homepage news by recent organic search clicks

Clicks SHALL be measured per personnel landing page and search term. Homepage ordering SHALL sum each profile’s distinct matched pairs once over seven days and display its newest qualifying story. The homepage SHALL compare stories by the preferred source’s publication date and display the selected story with that source’s date, title and link. Profiles selecting the same story SHALL share one entry ordered by their combined profile totals. The homepage SHALL display up to 25 distinct stories.

#### Scenario: Two searches lead to the same page and match one article

- **WHEN** two distinct queries lead to the same individual personnel profile with 28 and 22 organic clicks in the seven-day window and both match the same article ID
- **THEN** the profile total is 50 clicks and its selected story appears at most once in the top 25
- **AND** reprocessing either pair for the same window does not add those clicks again

#### Scenario: A profile has two distinct dated stories

- **WHEN** one query for a profile has 28 clicks and matches an older qualifying article, and a second query for the same profile has 22 clicks and matches a newer, distinct qualifying article in the same seven-day window
- **THEN** the profile total is 50 clicks and the homepage entry displays the newer story
- **AND** a change to the preferred article URL preserves both landing-page/search-term counts

#### Scenario: A later syndicated copy names the officer

- **WHEN** a profile has one story whose preferred source published Monday, a Friday copy that supplies the officer evidence, and a distinct qualifying story whose preferred source published Wednesday
- **THEN** the homepage selects the Wednesday story and displays its preferred source’s date, title and link
- **AND** the officer’s page links to the Friday copy for the Monday story

#### Scenario: More than 25 articles qualify

- **WHEN** 30 profiles with different seven-day click totals each select a distinct article
- **THEN** the homepage lists the 25 highest-ranked articles in descending click order

### Requirement: Schedule daily discovery and release publication

The news-discovery GitHub Action SHALL be scheduled for 7:00 a.m. every day in `America/Chicago`. The Action SHALL write discovery evidence and release outputs without issuing database mutations.

#### Scenario: The scheduled run finds a preferred copy of an existing article

- **WHEN** the daily search finds a preferred URL for an article already present in the database
- **THEN** it updates the saved evidence, release JSON and affected HTML, keeping the article ID and relationship source identities and adding the new occurrence's normalized-URL source ID

### Requirement: Persist the identity assigned by the daily Action

Daily SHALL use each occurrence’s normalized publisher URL as its source ID in the `com/serpapi/landing-page-search` namespace. Daily SHALL write confirmed duplicate-to-target source IDs under `CoverageLink` in the release’s private `builds/<release-id>/data/alias.json`. The build SHALL NOT write it.

#### Scenario: The release has no aliases yet

- **WHEN** `builds/<release-id>/data/alias.json` does not exist
- **THEN** Daily starts from `{"CoverageLink":{}}` and writes the file when it saves the release

#### Scenario: Two record kinds use the same source ID

- **WHEN** `alias.json` contains the same key under `CoverageLink` and another record kind
- **THEN** Daily preserves both mappings and uses the `CoverageLink` target to resolve the article

#### Scenario: Preferred copy changes after discovery

- **WHEN** Daily accepts URL A, then groups a qualifying duplicate B with it
- **THEN** the saved data carries both normalized URL source keys, and the rendered article carries the source pair for the occurrence shown
- **AND** article-to-assignment relationship IDs persist across updates

### Requirement: Publish to one release

The daily Action SHALL publish every destination of a run to the release it pinned. When its pinned release is no longer `current`, the daily Action SHALL re-pin to `current`.

#### Scenario: Promotion changes `current` during a run

- **WHEN** promotion changes `current` while the daily Action is publishing
- **THEN** `publish-page` rejects the old release, and that run changes no page of the new release

#### Scenario: The pinned release is no longer current

- **WHEN** the source checkpoint is pinned to a release that is no longer `current`
- **THEN** the daily Action closes that checkpoint, re-pins to `current` and re-derives its destinations from the new release (not built: `daily.ts` and `publication.ts` publish to the pinned `batch.releaseId`, and no step re-pins)

### Requirement: Replay all destinations

The daily Action SHALL advance its source checkpoint only after every destination of the matched article is rendered from saved data and made visible.

#### Scenario: The agency write fails after the profile write

- **WHEN** the profile write succeeds and the agency write fails
- **THEN** the next run re-renders both from saved data before the checkpoint advances

### Requirement: Reject stale writers

An older writer SHALL NOT replace a newer merged page.

#### Scenario: An older writer finishes last

- **WHEN** an older writer finishes after a newer one
- **THEN** its conditional write fails and the newer merged page stays served
