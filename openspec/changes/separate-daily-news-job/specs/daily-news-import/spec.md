## ADDED Requirements

### Requirement: The daily news job runs outside the intake CLI

The daily news job SHALL live in `jobs/daily-news/` and SHALL be run by `npm run daily-news`. It SHALL NOT be an intake source and SHALL NOT read or write the database. The source contract SHALL have no `daily` operation and the `sources` command SHALL have no `daily` subcommand. The job SHALL keep the namespace `com/serpapi/landing-page-search` for its source IDs and private keys.

#### Scenario: The scheduled run

- **WHEN** the `Landing page search` workflow runs
- **THEN** it runs `npm run daily-news`, and no step runs `npm run cli -- sources daily`

#### Scenario: Saved state from before the move

- **WHEN** the job first runs from `jobs/daily-news/` with `state.json` saved by the job in `sources/`
- **THEN** it reads that state under the same key and continues from it

### Requirement: The job writes one complete results file per finished run

When a run's final page publish has returned, the job SHALL write `results/latest.json` under its private prefix, replacing the earlier one. The file SHALL fit the shape in `src/shared/news-results.ts`. It SHALL hold every article the job gave its identity that has an officer link the job made, those officer links, each article's copies, and the run's homepage ranking with its clicks and window end date. It SHALL leave out officer links flagged `needsCorrection`.

#### Scenario: A run finds a new article

- **WHEN** a run links a new article to one officer and finishes
- **THEN** the file holds that article and every article of earlier runs

#### Scenario: A run searches nothing

- **WHEN** a run searches no term, or stops searching because the SerpApi allowance is used up, and reaches its final page publish
- **THEN** it writes the file with the articles of earlier runs and the run's homepage ranking

#### Scenario: A run fails before its final publish

- **WHEN** a run throws before its final page publish returns
- **THEN** the file of the earlier run stays as it is

#### Scenario: An article only another source linked

- **WHEN** the job's saved articles hold an article that the release's pages show and the job linked no officer to
- **THEN** the file does not hold it

#### Scenario: An officer link on another source's article

- **WHEN** the job links an officer to an article whose identity belongs to another source
- **THEN** the file does not hold that link, and the run's log names the article URL and the officer page path

#### Scenario: A link flagged for correction

- **WHEN** an officer link is flagged `needsCorrection` and is the article's only link the job made
- **THEN** the file holds neither the link nor the article

### Requirement: The results file names copies and officers as the job saved them

Each article in the file SHALL carry its saved source ID, its preferred URL, its normalized URL and its copies keyed by each copy's URL as saved. Each copy SHALL carry its source pair, URL, title, source name, publication date and summary. Each officer link SHALL carry its saved source ID, the officer page path, agency key, start date and title, and the URL of the copy that supports it, which SHALL be a key of the article's copies.

#### Scenario: Two copies

- **WHEN** an article has a preferred copy and one other copy
- **THEN** its copies hold two entries keyed by the two saved URLs, each with its own summary, and the preferred URL is one of the keys

#### Scenario: The preferred copy changes

- **WHEN** a later run prefers another copy of a saved article
- **THEN** the file holds the article with the same source ID and the new preferred URL

#### Scenario: A placement of another source's article

- **WHEN** the run's homepage ranking includes an article whose identity belongs to another source
- **THEN** the file's homepage does not hold that placement, and every placement it holds names an article in the file

### Requirement: The results file holds no article text and no database ID

The results file SHALL hold no extracted article body, no paragraph hash and no database ID.

#### Scenario: A copy with a saved body

- **WHEN** the job's saved copy of an article holds its extracted body and paragraph hashes
- **THEN** the copy's entry in the file holds neither

### Requirement: The news source acquires the results file

`com/serpapi/landing-page-search` SHALL be an ordinary source with an acquire and a transform. Its acquire SHALL download `results/latest.json` to its acquire output folder and SHALL fail when the file is missing or does not fit the shared shape.

#### Scenario: No results file

- **WHEN** the acquire finds no `results/latest.json`
- **THEN** it fails and says the job has not finished a run

#### Scenario: A file of another shape

- **WHEN** the file holds two officer links with one source ID
- **THEN** the acquire fails and names the source ID

### Requirement: The transform produces the coverage records

The transform SHALL produce `CoverageLinks`, `CoverageLinkAgencyPersonnel`, `CoverageHomepageWindows` and `CoverageHomepagePlacements` from the acquired file, each with the source namespace `com/serpapi/landing-page-search`. A `CoverageLink` SHALL be named by the article's source ID, which SHALL be a normalized URL, and an officer link by its own source ID. A window SHALL be named by its end date and a placement by the window's end date and its position.

#### Scenario: One article, two officers, two copies

- **WHEN** the file holds one article with two copies and two officers at one agency
- **THEN** the transform produces one `CoverageLink` whose `occurrences` holds both copies with their summaries, and two `CoverageLinkAgencyPersonnel` records with `confidence` `documented` and null `notes`

#### Scenario: The preferred copy changed

- **WHEN** a later file holds an article imported earlier, with the same source ID and a different preferred URL
- **THEN** the existing `CoverageLink` keeps its ID and its officer links, and takes the new URL and display values

#### Scenario: Homepage order

- **WHEN** the file's homepage holds three placements for the window ending 2027-01-02
- **THEN** the transform produces one `CoverageHomepageWindow` for 2027-01-02 with `placement_count` 3 and three `CoverageHomepagePlacement` records with those positions and clicks

#### Scenario: A later run for the same window

- **WHEN** a later file holds two placements for a window already imported with three
- **THEN** the window's `placement_count` becomes 2 and the records at positions 1 and 2 are updated

### Requirement: One coverage link per normalized URL

A `CoverageLink` that has a source namespace SHALL get its source ID as its ID, and the import SHALL stop with an error when that source ID is not a normalized URL. A `CoverageLink` of the news source and a `CoverageLink` of another source with the same normalized URL SHALL therefore be one record.

#### Scenario: Another source imported the URL first

- **WHEN** another source's `CoverageLink` has the ID `https://publisher.example/story` and the results file holds an article with that source ID and one officer
- **THEN** no second record is made, and the officer link is attached to that record

#### Scenario: The news source imported the URL first

- **WHEN** the news source's `CoverageLink` for `https://publisher.example/story` is in the database and another source later produces that URL
- **THEN** the other source's import updates the same record and `up` succeeds

#### Scenario: A source ID that is not a normalized URL

- **WHEN** a `CoverageLink` with a source namespace has the source ID `https://www.publisher.example/story/?utm_source=x`
- **THEN** the import stops and names the record

#### Scenario: The preferred copy moves to a URL another record holds

- **WHEN** a later file gives an article a preferred URL whose normalized URL another record holds
- **THEN** `up` fails on the unique index of `normalized_url` and changes nothing

### Requirement: An acquired results file is kept and replayed

The acquired results file SHALL stay in the workspace as the news source's acquire output, and `data reset` SHALL replay the latest one.

#### Scenario: A reset after an import

- **WHEN** `data reset` runs after an officer link was imported and the job's bucket prefix cannot be read
- **THEN** the reset produces that officer link from the acquired file

### Requirement: An officer link is made by the page key and then never moves

The transform SHALL find the agency_personnel row of an officer link through one function of the transform's data interface. That function SHALL return the match saved for the link's source ID when one exists. Otherwise it SHALL find the row by the stored personnel slug of the officer page path, the agency of the agency key, and the row's stored title and start date, and SHALL save the match under the link's source ID. It SHALL NOT match an officer's name.

#### Scenario: The key names one row

- **WHEN** the four values name one agency_personnel row and no match is saved
- **THEN** the article is linked to that row and the match is saved

#### Scenario: Two officers with one name at one agency

- **WHEN** two officers at one agency have the same name and the file names the page path of one
- **THEN** the link goes to the row of the officer whose page path the file names

#### Scenario: A printed date

- **WHEN** the start date in the file is `Jul 24, 2023`
- **THEN** the row is the one whose stored start date is `2023-07-24`

#### Scenario: A row with no start date

- **WHEN** the start date in the file is empty
- **THEN** the row is the one with that title at that agency that has no stored start date

#### Scenario: An agency with no page

- **WHEN** the agency key is `name:<agency name>`
- **THEN** the row is the officer's row at the agency of that stored name with that start date and title

#### Scenario: The row's title changes after the link was imported

- **WHEN** a link has a saved match and the row's stored title later differs from the title in the file
- **THEN** the link stays on the saved row

### Requirement: A link whose page key names no single row is left out and reported

When no match is saved and the four values name no row or more than one, the transform SHALL leave that officer link out, count it as not selected and log the article URL and the four values. It SHALL still produce the article's other officer links. It SHALL leave out an article left with no officer link, and a placement whose article is left out, move the later placements up one position, and set `placement_count` to the number kept.

#### Scenario: The key names no row

- **WHEN** an article has two officers and the four values of one name no row
- **THEN** the article and the other officer's link are produced, and the left-out link is counted and logged with the article URL and the four values

#### Scenario: The key names two rows

- **WHEN** the four values fit two agency_personnel rows
- **THEN** the link is left out, counted and logged

#### Scenario: An article left with no officer link

- **WHEN** an article's only officer link is left out and the article is at position 2 of three placements
- **THEN** the article is left out, the window has `placement_count` 2, and the article that was at position 3 is at position 2

### Requirement: An exclusion keeps a wrong officer link out of later imports

An officer link SHALL keep the same source ID in every results file, so that a workspace exclusion on that record keeps the link out of every later import. The import SHALL NOT delete an officer link that is already in the database.

#### Scenario: An excluded link is in the next file

- **WHEN** an officer link that was never imported is excluded and the next results file holds it again
- **THEN** the transform does not produce the link

#### Scenario: An excluded link was already imported

- **WHEN** an officer link is excluded after it was imported
- **THEN** no later import produces it, and it stays in the database
