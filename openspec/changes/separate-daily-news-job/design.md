# Separate the daily news job from the intake CLI

## Words used here

- **The job**: the daily news job, today `sources/com/serpapi/landing-page-search/`, run by `.github/workflows/discover-news.yml`.
- **The results file**: the one file the job writes for intake. Intake's word "finding" keeps its meaning: a reported defect.
- **The news source**: the intake source `com/serpapi/landing-page-search` after this change, with an acquire and a transform.
- **Officer link**: one `CoverageLinkAgencyPersonnel` record: an article linked to one agency_personnel row. The job's code calls it a relationship.
- **Page key**: the four values that name an agency_personnel row without a database ID (`release-page-updates`): officer page path, agency key, start date and title.
- **Preferred copy**: the copy of an article the job shows, chosen by the rules in `discover-officer-news`.

## Why

The job finds news about officers and writes it into the live pages of the website. Two things are wrong with where it stands.

- It is an intake source run by `intake sources daily`. It uses none of what a source is for: it has no acquire and no transform, and it never reads or writes the database. The owner's ruling (2027-01-01): too much of it is inside intake, and the job should be mostly independent.
- The news it finds never reaches the database. It exists only in the rewritten pages and in the job's private files. Intake has no import for it. A new website release therefore drops every article the job found.

## Goals

- The job runs without the intake CLI commands, the source contract or the database.
- Every officer link the job makes reaches the coverage tables through the ordinary intake path (acquire, transform, generate, up), so a new release shows it from the database.
- News still shows on the live pages the same morning the job finds it (owner, 2027-01-01).
- The job and the news source share the shape of one file and the namespace name.

## Non-goals

- No change to how the job finds, checks, ranks or publishes news. The rules in `discover-officer-news` stand.
- No website code change. The website already renders officer, agency and homepage news from the coverage tables.
- No new repository. The job stays in the intake repository (owner, 2027-01-01).
- The open setup items in intake issue #112 (repository variables under Terraform, the Search Console service account, the Bedrock permission, the first manual run) follow this change.
- No way to delete or correct an imported record. Nothing is deleted from the database (owner, 2027-01-01).

## What must not happen

- The job writes to the database.
- The results file holds a database ID (ruling of 2026-12-22, `release-page-updates`).
- The news source links an article to an officer by matching the officer's name. The job already knows the exact agency_personnel row from the page.
- An officer link, once imported, moves to another agency_personnel row.
- One article URL is held by two `CoverageLink` records (owner, 2027-01-01).
- The job's results exist only in the job's own files. Each import is an acquire, kept in the workspace like every other acquire (owner, 2027-01-01).

## Constraints

- The database is on the owner's computer. The job runs in GitHub Actions. The job cannot reach the database.
- Data enters the database only through canonical envelopes and recorded mutations (`openspec/config.yaml`).
- Intake emits only create, read and update (`src/shared/io/import-operations.ts`). Nothing is deleted from the database.
- All 572 `coverage_links` rows today come from sources that set no source namespace, and 428 of them have the normalized URL as their ID.
- `coverage_links.normalized_url` is unique. Loaded data fails loudly on duplicates (`openspec/config.yaml`, conflict policy).
- The owner's workspace folder is copied to and from the intake workspace bucket by the website repository's `npm run workspace:push` and `workspace:pull`. The job's prefix (`production/daily-search/`) is inside that bucket.
- Source IDs already published in pages use the namespace `com/serpapi/landing-page-search`. They must keep working.

## Approaches

### How the news reaches the database

1. **The job only finds; intake imports.** The job stops rewriting pages and news shows at the next release. This is ADR 0046. Rejected by the owner on 2027-01-01: news must show the same morning.
2. **The job rewrites pages and also hands its results to intake.** News shows the same morning and is in the database at the next release. Between releases the live pages show news the database does not hold yet. **Chosen (owner, 2027-01-01, confirmed against ADR 0046 the same day).**
3. **Run the job beside the database on the owner's computer.** Rejected: it runs only when that computer is on, each run needs a full build and deploy, and it is the least independent.

### Where the job's code lives

1. **Its own repository.** Rejected by the owner: about 600 lines of shared news code and the URL rule would exist in two repositories.
2. **The intake repository, outside the CLI.** Its own folder and entry point; it imports the shared news files directly. **Chosen (owner, 2027-01-01).**
3. **The website repository.** Rejected: it would put code that decides content in the repository whose rule is to decide nothing.

## Design

### Layout

| Part                                          | Where                                                                                                                                                                                                           | What it is                                                                                                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The job                                       | `jobs/daily-news/`                                                                                                                                                                                              | `daily.ts`, `publication.ts`, `release-pages.ts`, `storage.ts`, `providers.ts`, `discovery.ts`, `aliases.ts`, `article-http.ts` and `README.md`, moved, plus `main.ts`, the entry point |
| Shared news code                              | `sources/lib/news.ts`, `news-inference.ts`, `news-ranks.ts`, `src/shared/release-news.ts`, `normalizeCoverageUrl` in `src/cli/import/artifacts/facades/coverage-resolvers.ts`, `src/cli/parameter-store-env.ts` | Unchanged; the job imports them directly                                                                                                                                                |
| The results file shape and the namespace name | `src/shared/news-results.ts`                                                                                                                                                                                    | One zod shape and the constant `com/serpapi/landing-page-search`, imported by the job and the news source                                                                               |
| The news source                               | `sources/com/serpapi/landing-page-search/`                                                                                                                                                                      | `intake.source.ts` with `acquire` and `transform`, no `daily`                                                                                                                           |

Three things change in the moved files and nothing else:

- `aliases.ts` takes its namespace from its folder under `sources/` (`moduleSourceNamespace`), which throws outside `sources/`. It reads the constant in `src/shared/news-results.ts` instead. Every private key and source ID stays the same.
- Relative imports are re-pointed.
- `publication.ts` names the job's README by path in an error message; the path becomes `jobs/daily-news/README.md`.

The job's tests move to `test/jobs/daily-news/`. `tsconfig.json` `include` gains `jobs/**/*.ts`.

### The job's entry point

`npm run daily-news` runs `jobs/daily-news/main.ts`. It reads the three secrets (`SERPAPI_KEY`, `SEARCH_CONSOLE_CREDENTIALS`, `NEWS_INFERENCE_API_KEY`) from Parameter Store with the existing reader in `src/cli/parameter-store-env.ts`, builds the dependencies (`dailyDeps`) and calls `runDaily`. `.github/workflows/discover-news.yml` runs `npm run daily-news` in place of `npm run cli -- sources daily com/serpapi/landing-page-search`. Its schedule, concurrency group and environment variables do not change.

The `daily` operation leaves the source contract: it is removed from `IntakeSource` (`src/cli/intake-source.ts`) and from source discovery (`src/cli/source-discovery.ts`), and the `daily` subcommand of `sources` (`src/cli/sources/index.ts`) is deleted. No other source uses it.

### The results file

`runDaily` ends with a final `await publish()` (the call after the search loop, `daily.ts`), followed by the search-position comparisons. The job writes the results file when that final `publish()` has returned, before the comparisons. A run that throws before that point writes no file. A run that searches nothing, or that stops searching because the SerpApi allowance is used up, still reaches that point and writes the file.

The file has one fixed key, overwritten on every run:

`<NEWS_PRIVATE_PREFIX>results/latest.json`

The bucket keeps every version, so earlier files remain as history. `results/` is the job's output for intake, not one of its private working files.

The file is complete: it holds every officer link the job has made since its saved state began, not the day's additions.

```json
{
  "namespace": "com/serpapi/landing-page-search",
  "writtenAt": "2027-01-04T13:02:11Z",
  "articles": [
    {
      "sourceId": "https://publisher.example/story",
      "preferredUrl": "https://www.publisher.example/story",
      "normalizedUrl": "https://publisher.example/story",
      "occurrences": {
        "https://www.publisher.example/story": {
          "namespace": "com/serpapi/landing-page-search",
          "sourceId": "https://publisher.example/story",
          "url": "https://www.publisher.example/story",
          "title": "Officer named in county review",
          "sourceName": "Example Gazette",
          "publishedAt": "2027-01-02T00:00:00Z",
          "summary": "…"
        },
        "https://copy.example/story": {
          "namespace": "com/serpapi/landing-page-search",
          "sourceId": "https://copy.example/story",
          "url": "https://copy.example/story",
          "title": "…",
          "sourceName": "…",
          "publishedAt": "2027-01-03T00:00:00Z",
          "summary": "…"
        }
      },
      "officers": [
        {
          "sourceId": "…the officer link's saved source ID…",
          "personnelPath": "/personnel/jane-doe-ab12cd/",
          "agencyKey": "/tx/dallas-county/irving/irving-police-department-x1y2z3/",
          "startDate": "Jun 1, 2019",
          "title": "Police Officer",
          "occurrenceUrl": "https://copy.example/story"
        }
      ]
    }
  ],
  "homepage": {
    "windowEnd": "2027-01-02",
    "placements": [{ "articleSourceId": "…", "position": 1, "clicks": 14 }]
  }
}
```

**Which articles.** The job's saved `articles` (`state.json`) also hold every article the release's pages show, including other sources' coverage. The file holds an article only when the job gave the article its identity (its saved `namespace` is this namespace) and it has at least one officer link the job made. It holds only those officer links, and leaves out one flagged `needsCorrection` (the job's flag for a link whose supporting text a corrected extraction removed).

**An article another source owns.** When the job links an officer to an article whose identity belongs to another source, that link is not in the file. It shows on the live page until the next release and not after. The job logs each such link on every run so the owner sees it.

**An article's identity.** `sourceId` is the article's saved source ID: the normalized URL of the first copy the job found. The job never changes it, so it stays the same when the preferred copy changes. The shared shape rejects a `sourceId` that is not a normalized URL (`normalizeCoverageUrl` returns it unchanged).

**Copies.** `occurrences` is keyed by each copy's `url` exactly as the job saved it, which is the key the website reads (`src/lib/data/coverage.ts`, `src/lib/data/release-news.ts` in the website). `preferredUrl` and each officer's `occurrenceUrl` are keys of `occurrences`. Each entry holds `namespace`, `sourceId`, `url`, `title`, `sourceName`, `publishedAt` and `summary`, with null where the job saved null. It holds no extracted body, paragraphs or paragraph hashes.

**An officer.** The page key: officer page path, agency key (the agency path, or `name:<agency name>` for an agency with no page), start date and title, as the job saved them from the officer page. The file holds no database ID and no supporting text; the job saves `notes` as null on every officer link and the news source writes null.

**Homepage.** `placements` is the ranking of that final `publish()` (`homeUpdate()`): up to 25 stories with their seven-day clicks. `windowEnd` is the end date of the Search Console window the run used. A placement names its article by the article's saved source ID. The ranking can include an article another source owns; that placement is not in the file, and the placements after it keep the positions the job gave them.

**Shape check.** The shared shape rejects a file in which two articles, or two officer links, have one `sourceId`, or in which a placement names an article the file does not hold. The job stops with an error and writes nothing when what it would write fails that check.

### The news source

`sources/com/serpapi/landing-page-search/intake.source.ts` `produces` `CoverageLinks`, `CoverageLinkAgencyPersonnel`, `CoverageHomepageWindows` and `CoverageHomepagePlacements`.

**Acquire** downloads `results/latest.json` to its acquire output folder and checks it against the shared shape. It reads the bucket and prefix from `NEWS_PRIVATE_BUCKET` and `NEWS_PRIVATE_PREFIX` in the owner's `.env` (`.env.example` lists both). A missing file is an error that says the job has not finished a run. The downloaded file is then an acquire like any other: it stays in the workspace's command folder, `workspace:push` copies it to the workspace bucket, and `data reset` replays it. The job's results are therefore never held only by the job.

**Transform** reads that file and writes, all with `source_namespace` `com/serpapi/landing-page-search`:

- One `CoverageLink` per article, named by the article's `sourceId`, which is also its `source_id`. `url`, `title`, `source_name`, `published_at` and `summary` are those of the preferred copy's entry; `normalized_url` is the file's `normalizedUrl`; `occurrences` is the file's `occurrences`. A changed preferred copy updates the same record, because the record is named by the first copy's URL.
- One `CoverageLinkAgencyPersonnel` per officer link, named by the link's `sourceId`, which is also its `source_id`: `coverage_link_id` names the article's record, `agency_personnel_id` is the row the lookup below returns, `occurrence_url` is `occurrenceUrl`, `confidence` is `documented` (the value the job saves) and `notes` is null.
- One `CoverageHomepageWindow` named by `windowEnd`, and one `CoverageHomepagePlacement` per kept placement named by `windowEnd` and position. A later run for the same `windowEnd` therefore updates the same records.

**Finding the officer's row.** The transform's data interface gains one function beside `resolvePersonnel`. It takes the officer link's `sourceId` and the page key and returns the source's own ID of one agency_personnel row.

- It first returns the match saved for that `sourceId`, when one exists, without looking at the page key. A link therefore never moves to another row, and a later change of the row's title or start date does not lose the link.
- With no saved match it finds the row: the person whose stored personnel slug is the page path's slug; among that person's agency_personnel rows, the ones at the agency whose page path is the agency key, or, for `name:<agency name>`, at the agency of that stored name; among those, the row whose stored `title` equals the title and whose stored `start_date` equals the start date. The officer page prints a start date as `Jul 24, 2023` (`formatAssignmentDate` in the website) and prints nothing for a row without one; the lookup turns that text back into `2023-07-24` and treats an empty value as a row with no start date. It compares with the same stored values the officer page is built from, not with the roster query of `personnel-resolver.ts`, which substitutes other values.
- When exactly one row fits, it saves the match under the link's `sourceId` and records the source's own ID in the ledger, as `resolvePersonnel` does for a row it returns.
- It matches no officer name.

**Left out and reported.** When the page key names no row, or more than one, that officer link is left out. An article left with no officer link is left out, and so is a placement whose article is left out; the placements after it move up one position. The window's `placement_count` is the number of placements kept. Each left-out record is counted in the transform's `notSelected` accounting and logged with the article URL and, for an officer link, the page key, the way the YouTube source reports a video with no officer linked.

**One record per URL (owner, 2027-01-01).** A `CoverageLink`'s source ID is a normalized URL, and that URL is the record's ID, so one URL is one record whichever source produced it. Coverage from sources without a source namespace already works this way: its ID is the normalized URL. `coverageLinkIdResolver` (`src/cli/import/artifacts/facades/coverage-resolvers.ts`) today gives a record that has a source namespace a newly made ID instead. That branch changes: a `CoverageLink` with a source namespace resolves to its source ID, and the resolver stops with an error when that source ID is not a normalized URL. No source uses that branch today, so no existing record changes. The rule names no namespace.

The effect: when another source holds the URL of the first copy of one of the job's articles, in either import order, both produce the same record. The record takes the values of whichever source was imported last, and the job's officer links attach to it.

Two cases still fail `up` on the unique index of `normalized_url`, loudly, as the conflict policy requires. The owner excludes one record (`source-exclusions`) and runs again.

- The preferred copy of one of the job's articles changes to a URL that another record already holds.
- The job's article has the URL of one of the 144 older rows whose ID is not their normalized URL.

**Reset.** The news source takes part in `data reset` like every source: reset replays its latest acquire, which holds every officer link the job has made, and skips the source when it has no acquire. An imported link therefore stays in the database across resets.

### Order for a website release

1. `intake data acquire com/serpapi/landing-page-search`, then transform, generate and up.
2. Build and deploy the website.

A release built without step 1 does not show, on officer and agency pages, the news found since the last import. The news is not lost: the next import and release show it.

### The job on a new release

No change. When the release changes, the job already pins the new one and merges the news its pages show into its saved articles (`daily.ts`, the `state.releaseId !== snapshot.releaseId` branch); a batch still pending for the old release is finished on the old release first. Officer and agency pages of the new release show what the database held at the build, plus what the job finds from then on. The home page is different: every run writes the ranked stories to it from the job's saved articles, so stories of the last seven days show there whether or not they were imported. The note "not built" on the scenario "The pinned release is no longer current" in `discover-officer-news` is out of date and is corrected to describe this.

### A wrong match

Nothing is deleted from the database, and this change builds no way to correct an imported officer link.

- **Not yet imported.** A workspace exclusion on the officer link's source record (`source-exclusions`) keeps it out of every import. The link's `sourceId` is the same in every results file, so the exclusion keeps applying.
- **Already imported.** The link stays in the database. How an imported wrong link is corrected is an open item for the owner, outside this change. The column `correction_reason` exists for it and nothing sets or reads it.
- **On the live page.** The job cannot see an exclusion. The link stays on the live page, and the job can write it again on a later run.

### Infrastructure

Nothing changes. The job's role already writes under its own prefix of the intake workspace bucket, which covers `results/`. The acquire runs on the owner's computer with the owner's AWS profile.

### Older designs and documents

- **ADR 0046** (`docs/adr/0046-one-write-path-to-the-website-on-plain-postgres.md`, Proposed 2026-11-30). The owner's ruling of 2027-01-01 replaces its decision 2 for the job ("Nothing in intake writes to the website's bucket…"), its decision 3 (the search as acquire and transform with `resolvePersonnel`) and its first two consequences (removing `storage.ts` and `publication.ts`; losing same-day publication). Decision 1 holds: the job's records reach the database only as envelopes through the mutation chain. Decision 4 (plain Postgres) is untouched. The ADR gets a dated note saying so.
- **`discover-officer-news`**: its paths change from `sources/com/serpapi/landing-page-search/` to `jobs/daily-news/`, and the re-pin scenario is corrected as above. "It does not depend on Intake's database-reset source imports" and "without issuing database mutations" stay true of the job.
- **`publish-release-news` in the website repository** (`proposal.md`, `design.md` and `specs/release-page-updates/spec.md`): the text about "the manual `workspace:pull` and Intake import" is replaced by a pointer to this change. That is a documentation edit in the website repository.
- **`acquire-secrets`** and **`release-page-updates`** (accepted intake specs): both name the deleted command or the old folder. This change carries their deltas.
- `.env.example`, `src/cli/README.md`, `src/cli/sources/README.md` and the comment at the top of `src/cli/parameter-store-env.ts` name `sources daily`; they are updated.

## Limits

- Between releases the live pages show news the database does not hold. This is the accepted cost of same-morning news.
- An officer link the job adds to an article another source owns does not reach the database.
- An imported wrong match stays in the database and on the pages. Correcting one is an open item outside this change.
- When two sources produce one `CoverageLink`, its values are those of the source imported last.
- Two cases of one URL in two records still fail `up` and need an exclusion, as described above.
- On a release built without the import, the home page shows recent stories that the officer and agency pages do not.
- The row lookup depends on the one date format the officer page prints. A change to that format in the website stops new links from being found until the lookup follows it; saved matches are not affected.

## Left to the builder

- The name and signature of the new function on the transform's data interface, and the tables or view it reads, within the rules above.
- How the acquire downloads from the bucket (the job's `storage.ts` shows one way with the AWS CLI).
- Whether `main.ts` reuses `dailyDeps` as it is.
- The zod details of `src/shared/news-results.ts`, within the example and rules above.

## Owner rulings this design follows (2027-01-01)

1. News shows the same morning and also reaches the database through intake. ADR 0046 is replaced on that point.
2. The job stays in the intake repository, outside the CLI.
3. The job's results are acquired and kept in the workspace like every acquire. Nothing is deleted from the database.
4. A coverage link's source ID is its normalized URL, so one link is one record.

## Calls made in writing this up (not owner decisions)

1. The officer's row is found by the page key through a new function that saves its match, not by the shared name matching.
2. The results file is complete on every run and has one fixed key. The news source's acquire downloads it; the job does not write command folders itself.
3. The file holds only articles the job gave their identity, with the officer links the job made. A link the job adds to another source's article is not imported.
4. Ruling 4 is met by changing the one branch of the coverage resolver that makes a new ID for a record with a source namespace.
5. The job's folder is `jobs/daily-news/` and its command is `npm run daily-news`. The news source keeps the folder and namespace `com/serpapi/landing-page-search`.
6. A link whose page key names no single row is left out and reported; the rest of the article is imported.
7. The homepage order is imported, so a new release's home page shows stories before the job's next run.
