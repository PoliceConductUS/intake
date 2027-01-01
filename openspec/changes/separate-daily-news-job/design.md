# Separate the daily news job from the intake CLI

## Why

The daily news job finds news about officers and writes it into the live pages of the website. Two things are wrong with where it stands.

- It is an intake source (`sources/com/serpapi/landing-page-search/`, run by `intake sources daily`). It uses none of what a source is for: it has no acquire and no transform, and it never reads or writes the database. The owner's ruling (2027-01-01): too much of it is inside intake, and the job should be mostly independent.
- The news it finds never reaches the database. It exists only in the rewritten pages and in the job's private files. The website's `publish-release-news` change says the news stays after a later build "once the manual `workspace:pull` and Intake import have brought it into the database". Intake has no such import and no `workspace:pull` command. A new website release therefore drops every article the job found.

## Goals

- The job runs without the intake CLI, the source framework or the database.
- Every article the job confirms reaches the four coverage tables through the ordinary intake path (acquire → transform → generate → up), so a new release shows it from the database.
- News still shows on the live pages the same morning the job finds it (owner, 2027-01-01).
- The job and the import share one thing: the format of one file.

## Non-goals

- No change to how the job finds, checks, ranks or publishes news. The rules in `discover-officer-news` stand.
- No change to the website. It already renders officer, agency and homepage news from the coverage tables.
- No new repository. The job stays in the intake repository (owner, 2027-01-01).
- The open setup items in intake issue #112 (repository variables under Terraform, the Search Console service account, the Bedrock permission, the first manual run) are not part of this change. They follow it.
- No hosted database, and no run of the job on the owner's computer.

## What must not happen

- The job writes to the database, or the database path depends on the job's private working files.
- The findings file holds a database ID (ruling of 2026-12-22, `release-page-updates`).
- The import links an article to an officer by matching a name. The job already knows the exact agency_personnel row from the page.
- A second copy of the URL rule or the article shapes appears.
- Two `CoverageLink` records hold one normalized URL.

## Constraints

- The database is on the owner's computer. The job runs in GitHub Actions. The job cannot reach the database.
- Data enters the database only through canonical envelopes and recorded mutations (`openspec/config.yaml`).
- The job's private files sit under its own prefix of the intake workspace bucket. That bucket keeps every version and deletes nothing.
- Source IDs already published in pages use the namespace `com/serpapi/landing-page-search` and the normalized publisher URL. They must keep working.

## Approaches

### How the news reaches the database

1. **The job only finds; intake imports.** The job stops rewriting pages. News shows at the next release. Smallest job; the database is always first. Rejected by the owner: news must show the same morning.
2. **The job rewrites pages and also hands its findings to intake.** News shows the same morning and is in the database at the next release. Between releases the live pages show news the database does not hold yet. **Chosen (owner, 2027-01-01).**
3. **Run the job beside the database on the owner's computer.** Rejected: it runs only when that computer is on, each run needs a full build and deploy, and it is the least independent.

### Where the job's code lives

1. **Its own repository.** Fully separate. Rejected by the owner: about 600 lines of shared news code and the URL rule would exist in two repositories.
2. **The intake repository, outside the CLI.** Its own folder and entry point; it imports the shared news files directly. **Chosen (owner, 2027-01-01).**
3. **The website repository.** Rejected: it would put code that decides content in the repository whose rule is to decide nothing.

## Design

### Layout

| Part                    | Where                                                                                                            | What it is                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The job                 | `jobs/daily-news/`                                                                                               | `daily.ts`, `publication.ts`, `release-pages.ts`, `storage.ts`, `providers.ts`, `discovery.ts`, `aliases.ts`, `article-http.ts`, moved as they are, plus `main.ts`, the entry point |
| Shared news code        | `sources/lib/news.ts`, `news-inference.ts`, `news-ranks.ts`, `src/shared/release-news.ts`, the coverage URL rule | Unchanged; the job imports them directly                                                                                                                                            |
| The findings file shape | `src/shared/news-findings.ts`                                                                                    | One zod shape, imported by the job (to write) and the import (to read)                                                                                                              |
| The import              | `sources/com/serpapi/landing-page-search/`                                                                       | An ordinary source: `acquire` and `transform`, no `daily`                                                                                                                           |

The job's tests move to `test/jobs/daily-news/`.

### The job's entry point

`npm run daily-news` runs `jobs/daily-news/main.ts`. It reads the three secrets (`SERPAPI_KEY`, `SEARCH_CONSOLE_CREDENTIALS`, `NEWS_INFERENCE_API_KEY`) from Parameter Store with the existing `parameter-store-env` reader, builds the dependencies (`dailyDeps`) and calls `runDaily`. `.github/workflows/discover-news.yml` runs `npm run daily-news` in place of `npm run cli -- sources daily com/serpapi/landing-page-search`. Its schedule, concurrency group and environment variables do not change.

The `daily` operation leaves the source contract: `daily` is removed from `IntakeSource` (`src/cli/intake-source.ts`) and from source discovery (`src/cli/source-discovery.ts`), and the `sources daily` command is deleted. No other source uses it.

The job keeps the namespace `com/serpapi/landing-page-search` for source IDs and for the keys of its private files. Nothing saved is renamed or moved.

### The findings file

At the end of every run that finishes, after the checkpoint has advanced, the job writes one file:

`<NEWS_PRIVATE_PREFIX>findings/<run time, UTC, YYYYMMDDTHHMMSSZ>.json`

The file is complete: it holds every officer link the job has made since its saved state began, not the day's additions. The newest file replaces all earlier ones for the import. Earlier files stay in the bucket as history.

```json
{
  "namespace": "com/serpapi/landing-page-search",
  "writtenAt": "2027-01-04T13:02:11Z",
  "releaseId": "027f94d4bd340fcb8ed0b8e7af54e318c7cf1a53",
  "articles": [
    {
      "sourceId": "…the article's saved source ID, or absent…",
      "normalizedUrl": "https://publisher.example/story",
      "url": "https://www.publisher.example/story?ref=home",
      "title": "Officer named in county review",
      "sourceName": "Example Gazette",
      "publishedAt": "2027-01-02",
      "summary": "…",
      "occurrences": {
        "https://publisher.example/story": {
          "url": "…",
          "title": "…",
          "sourceName": "…",
          "publishedAt": "2027-01-02"
        },
        "https://copy.example/story": {
          "url": "…",
          "title": "…",
          "sourceName": "…",
          "publishedAt": "2027-01-03"
        }
      },
      "officers": [
        {
          "sourceId": "…the relationship's saved source ID…",
          "personnelPath": "/personnel/jane-doe-ab12cd/",
          "agencyKey": "/tx/dallas-county/irving/irving-police-department-x1y2z3/",
          "startDate": "Jun 1, 2019",
          "title": "Police Officer",
          "occurrenceUrl": "https://copy.example/story",
          "supportingText": "…the paragraphs that name the officer and the agency…"
        }
      ]
    }
  ],
  "homepage": {
    "windowEnd": "2027-01-02",
    "placements": [
      {
        "normalizedUrl": "https://publisher.example/story",
        "position": 1,
        "clicks": 14
      }
    ]
  }
}
```

**Which articles.** The job's saved `articles` also hold every article the release's pages show, including other sources' coverage (`daily.ts` merges the pages' news on each new release). The file holds an article only when it has at least one officer link the job made (a relationship in this namespace), and only those links. A link flagged `needsCorrection` is left out.

**An article's identity.** `sourceId` is the article's saved source ID in this namespace. The job sets it from the first copy it finds and never changes it, so it survives a change of preferred copy. It is absent when the article's identity belongs to another source and the job only added an officer link to it. `normalizedUrl`, `url` and the display values are those of the preferred copy. No alias map is in the file: the saved source ID already stays the same across copies.

**An officer.** The four values that `release-page-updates` uses as the key of an agency_personnel row: officer page path, agency key (the agency path, or `name:<agency name>` for an agency with no page), start date and title. Start date and title are the text the officer page prints. `supportingText` is the text of the paragraphs the job saved as support for the link. The file holds no database ID.

**Other values.** `occurrences` holds the display values of each copy and no extracted body or paragraph hash. `homepage.placements` is the order the job wrote to the home page in this run, up to 25 stories with their seven-day clicks, each named by the normalized URL of its article. `windowEnd` is the last day of the Search Console window the run used.

The job writes nothing when the run stops before its checkpoint advances.

### The import

`sources/com/serpapi/landing-page-search/intake.source.ts` becomes an ordinary source that `produces` `CoverageLinks`, `CoverageLinkAgencyPersonnel`, `CoverageHomepageWindows` and `CoverageHomepagePlacements`.

**Acquire** lists `findings/` under the job's prefix, downloads the newest file to its acquire output folder and checks it against the shared shape. It reads the bucket and prefix from `NEWS_PRIVATE_BUCKET` and `NEWS_PRIVATE_PREFIX`. No findings file is an error that says the job has not finished a run.

**Transform** reads that one file and writes:

- One `CoverageLink` per article that has a `sourceId`: `url`, `normalized_url`, `title`, `source_name`, `published_at`, `summary`, `occurrences`, with source namespace `com/serpapi/landing-page-search` and that source ID as the record name. The coverage resolver already gives a record with a source namespace one ID per source ID (`coverageLinkIdResolver`), so a changed preferred copy updates the same record.
- One `CoverageLinkAgencyPersonnel` per officer: the relationship's `sourceId`, `occurrence_url`, `confidence` `documented` (the value the job saves today), and `notes` holding `supportingText`.
- One `CoverageHomepageWindow` for `windowEnd` and one `CoverageHomepagePlacement` per placement.

**One record per URL, across sources.** `coverage_links.normalized_url` is unique, and coverage from sources without a source namespace uses the normalized URL as its ID. Today a job article whose normalized URL another source already imported would get a second ID and fail `up` on that index. This change adds one rule to the shared import: a `CoverageLink` of this namespace whose normalized URL an existing record of another source already holds resolves to that record, and leaves that record's values as they are. The job's officer links and placements then attach to it. An article with no `sourceId` in the file is always such a case: the import makes no `CoverageLink` for it and attaches its officer links to the record of its normalized URL. When no record holds that URL, the links are left out and reported.

**Finding the officer's row.** The transform asks intake for the agency_personnel row of the four-value key. This needs one new function on the transform's data interface, beside `resolvePersonnel`. It takes officer page path, agency key, start date and title and returns the one row they name, as the source's own ID of that row, recording the mapping in the ledger as `resolvePersonnel` does. It finds the person by the stored personnel slug of the page path, the agency by the stored agency path (or, for `name:<agency name>`, by that stored name among the person's rows), and the row by its stored `title` and its stored `start_date`. The page prints `start_date` with the website's `formatAssignmentDate`: a real date as `Jul 24, 2023`, any other stored value as it is stored, and nothing for a row without one. The lookup turns text of the form `Jul 24, 2023` back into `2023-07-24` and compares any other text with the stored value as it is. It matches no names.

When the key names no row, or more than one, that officer's link is left out and reported as a finding naming the article URL and the four values. The article and its other officers are still imported. An article left with no officer is left out and reported.

**Homepage placements.** A placement whose article was left out is dropped, the placements after it move up one position, and `placement_count` is the number kept. A later file for the same `windowEnd` replaces that window's placements through the ordinary handling of records a source no longer produces.

The source runs when the owner runs it, like every other source. It is not part of the job and the job does not wait for it.

### Order for a website release

1. `intake data acquire com/serpapi/landing-page-search`, then transform, generate and up.
2. Build and deploy the website.

A release built without step 1 does not show, on officer and agency pages, the news found since the last import. The news is not lost: the next import and release show it.

### The job on a new release

No change. When the release changes, the job already pins the new one and merges the news its pages show into its saved articles (`daily.ts`, the `state.releaseId !== snapshot.releaseId` branch); a batch still pending for the old release is finished on the old release first. Officer and agency pages of the new release show what the database held at the build, plus what the job finds from then on. The home page is different: every run writes the ranked stories to it from the job's saved articles, so stories of the last seven days show there whether or not they were imported. The note "not built" on the scenario "The pinned release is no longer current" in `discover-officer-news` is out of date and is corrected to describe this.

### A wrong match

A wrong article-to-officer link is removed with a workspace exclusion on that source record (`source-exclusions`), as for any source. The link's source ID is the same in every findings file, so the exclusion keeps applying to later imports. The next release does not show the link. Until then it stays on the live page. The column `correction_reason` stays unused by this change.

### Infrastructure

Nothing changes. The job's role already writes under its own prefix of the intake workspace bucket, which covers `findings/`. The acquire runs on the owner's computer with the owner's AWS profile.

### Older designs

- `discover-officer-news`: the sentences "It does not depend on Intake's database-reset source imports" and "without issuing database mutations" stay true of the job. Its paths change from `sources/com/serpapi/landing-page-search/` to `jobs/daily-news/`, and the re-pin scenario is corrected as above.
- `publish-release-news` (intake and website): the sentence about "the manual `workspace:pull` and Intake import" is replaced by a pointer to this change.

## Limits

- Between releases the live pages show news the database does not hold. This is the accepted cost of same-morning news.
- A wrong match stays on the live page until the next release.
- On a new release built without the import, the home page shows recent stories that the officer and agency pages do not.
- The row lookup depends on the one date format the officer page prints. A change to that format in the website stops the import until the lookup follows it.
- The findings file grows with every confirmed article. At five terms a day at most, it stays small.

## Left to the builder

- The name and exact signature of the new row lookup on the transform's data interface.
- How the acquire lists and downloads from the bucket (the job's `storage.ts` shows one way with the AWS CLI).
- Whether `main.ts` reuses `dailyDeps` as it is or takes it over.
- The field order and zod details of `src/shared/news-findings.ts`, within the example above.
- How a record of this source refers to a `CoverageLink` of another source inside the import (the rule is fixed above; the mechanism is not).

## Calls made in writing this up (not owner decisions)

1. One `CoverageLink` per normalized URL across sources: a job article that another source already imported attaches its officer links to the existing record, which keeps its own values. This adds a rule to shared import code.
2. The officer's row is found by the four-value page key through a new lookup, not by name matching. The lookup parses the start date the page prints.
3. The findings file is complete on every run; the import reads only the newest.
4. The file holds only articles with an officer link the job made, and leaves out links flagged `needsCorrection`.
5. The job's folder is `jobs/daily-news/` and its command is `npm run daily-news`. The import keeps the folder and namespace `com/serpapi/landing-page-search`.
6. A link whose key names no row is left out and reported; the rest of the article is imported. A placement of a left-out article is dropped and the rest move up.
7. A wrong match is removed with a workspace exclusion.
