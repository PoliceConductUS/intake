## ADDED Requirements

### Requirement: The daily news job runs outside the intake CLI

The daily news job SHALL live in `jobs/daily-news/` and SHALL be run by `npm run daily-news`. It SHALL NOT be an intake source, SHALL NOT be run by the intake CLI, and SHALL NOT read or write the database. The source contract SHALL have no `daily` operation and the CLI SHALL have no `sources daily` command.

#### Scenario: The scheduled run

- **WHEN** the `Landing page search` workflow runs
- **THEN** it runs `npm run daily-news`, and no step runs `intake sources daily`

#### Scenario: The old command

- **WHEN** someone runs `intake sources daily com/serpapi/landing-page-search`
- **THEN** the CLI reports an unknown command

### Requirement: The job writes one complete findings file per finished run

After a run's checkpoint advances, the job SHALL write `findings/<run time, UTC>.json` under its private prefix. The file SHALL hold every article with an officer link the job made, each article's copies, those officer links, and the homepage order of the run with its clicks and window end date. It SHALL leave out officer links flagged `needsCorrection`. The file SHALL fit the shape in `src/shared/news-findings.ts`. It SHALL hold no extracted article body and no database ID.

#### Scenario: A run finds a new article

- **WHEN** a run confirms a new article about one officer and finishes
- **THEN** the new findings file holds that article and every article of earlier runs

#### Scenario: A run finds nothing new

- **WHEN** a run finishes without a new article
- **THEN** it still writes a findings file, with the articles of earlier runs and the run's homepage order

#### Scenario: A run stops early

- **WHEN** a run stops before its checkpoint advances
- **THEN** it writes no findings file

#### Scenario: An article only another source linked

- **WHEN** the job's saved articles hold an article that the release's pages show and the job linked no officer to
- **THEN** the file does not hold it

#### Scenario: An officer in the file

- **WHEN** the file names an officer of an article
- **THEN** it names them by officer page path, agency key, start date and title, with the URL of the copy that supports the link and the supporting text

### Requirement: Intake acquires the newest findings file

`com/serpapi/landing-page-search` SHALL be an ordinary source with an acquire and a transform. Its acquire SHALL download the newest findings file to its acquire output folder and SHALL fail when the file does not fit the shared shape or when no findings file exists.

#### Scenario: Several findings files

- **WHEN** `findings/` holds files of three runs
- **THEN** the acquire downloads only the newest

#### Scenario: No findings file

- **WHEN** the acquire finds no file under `findings/`
- **THEN** it fails and says the job has not finished a run

### Requirement: The transform produces the coverage records

The transform SHALL produce `CoverageLinks`, `CoverageLinkAgencyPersonnel`, `CoverageHomepageWindows` and `CoverageHomepagePlacements` from the acquired file, with the source namespace `com/serpapi/landing-page-search`, the article's saved source ID on each `CoverageLink`, and the relationship's saved source ID on each officer link.

#### Scenario: One article, two officers, two copies

- **WHEN** the file holds one article with two copies and two officers at one agency
- **THEN** the import produces one `CoverageLink` whose `occurrences` holds both copies, and two `CoverageLinkAgencyPersonnel` records

#### Scenario: The preferred copy changed

- **WHEN** a later file holds an article imported earlier, with the same source ID and a different preferred URL
- **THEN** the existing `CoverageLink` keeps its ID and its officer links, and takes the new URL and display values

#### Scenario: Homepage order

- **WHEN** the file's homepage holds three placements for the window ending 2027-01-02
- **THEN** the import produces one `CoverageHomepageWindow` for 2027-01-02 with `placement_count` 3 and three `CoverageHomepagePlacement` records in that order with their clicks

### Requirement: One coverage link per normalized URL across sources

When a `CoverageLink` of another source already holds the normalized URL of an article in the findings file, the import SHALL make no second record. It SHALL attach the article's officer links and homepage placements to the existing record and SHALL leave that record's values unchanged. An article with no source ID in the file SHALL be handled the same way, and when no record holds its normalized URL its officer links SHALL be left out and reported.

#### Scenario: The article is already in the database from another source

- **WHEN** the file holds an article whose normalized URL another source already imported, with one officer
- **THEN** the existing record keeps its ID and values, no second record is made, and the officer link is attached to the existing record

#### Scenario: An article of another source with no record

- **WHEN** the file holds an article with no source ID and no record holds its normalized URL
- **THEN** its officer links are left out and one finding names the article URL

### Requirement: Homepage placements follow the imported articles

The import SHALL drop a placement whose article was left out, move the later placements up one position, and set `placement_count` to the number kept.

#### Scenario: The second of three articles is left out

- **WHEN** the file holds three placements and the article at position 2 is left out
- **THEN** the window has `placement_count` 2, and the article that was at position 3 is at position 2

### Requirement: An officer link is made by the page key, never by name

The transform SHALL find the agency_personnel row of an officer link by officer page path, agency key, start date and title, comparing the stored personnel slug, agency path, title and start date. The import SHALL NOT match a name.

#### Scenario: Two officers with one name at one agency

- **WHEN** two officers at one agency have the same name and the file names the page path of one
- **THEN** the link goes to the row of the officer whose page path the file names

#### Scenario: A printed date

- **WHEN** the start date in the file is `Jul 24, 2023`
- **THEN** the row is the one whose stored start date is `2023-07-24`

### Requirement: A link whose key names no single row is left out and reported

When the four values name no row or more than one, the import SHALL leave that officer link out and report it with the article URL and the four values, and SHALL import the rest of the article. An article left with no officer link SHALL be left out and reported.

#### Scenario: The key names one row

- **WHEN** the four values name one agency_personnel row
- **THEN** the article is linked to that row

#### Scenario: The key names no row

- **WHEN** an article has two officers and the four values of one name no row
- **THEN** the article and the other officer's link are imported, and one finding names the article URL and the four values

#### Scenario: A row with no start date

- **WHEN** the start date in the file is empty
- **THEN** the row is the one with that title at that agency whose stored start date is empty

#### Scenario: An agency with no page

- **WHEN** the agency key is `name:<agency name>`
- **THEN** the row is the officer's row at the agency of that name with that start date and title

### Requirement: A wrong officer link is removed by an exclusion

An officer link of this source SHALL keep the same source ID in every findings file, so that a workspace exclusion on that record removes the link from every later import.

#### Scenario: An excluded link is in the next file

- **WHEN** an officer link is excluded and the next findings file holds it again
- **THEN** the import does not produce the link
