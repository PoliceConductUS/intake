## Why

The daily news Action belongs to Intake, but its requirements were in the website's `publish-release-news` change. The website build also stopped writing the roster and page data the Action read, so the Action has to read the pages.

## What Changes

- Hold the requirements for news discovery, evidence, search position and homepage ranking here. The website change keeps the release files, the release API and the page hooks.
- Read officers, agency_personnel rows and shown news from the pages of the release. Save them once per release in the Action's own `roster.json`.
- Start the saved page data on first use, because the build does not write it; write `alias.json` only when Daily records a new alias.
- Read `release-snapshot` as `{releaseId, artifacts}`.

## Capabilities

### New Capabilities

- `officer-news-discovery`: how the daily Action finds, records, ranks and publishes officer news.

## Impact

Affected code: `sources/com/serpapi/landing-page-search/` and `src/shared/release-news.ts`. The website's news items carry the hooks `data-news-publisher`, `data-news-date`, `data-news-summary`, `data-news-notes` and `data-news-officers`.

No migration, generated type, loaded data or data reset is needed. The scheduled workflow stays disabled until the website's production cutover.
