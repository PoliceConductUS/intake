# ADR 0046: One Write Path to the Website, on Plain Postgres

## Status

Proposed (2026-11-30). Owner's rulings of 2026-11-30: news publishing gets no
exception, and nothing depends on Supabase-specific functionality.

## Context

**Two ways to reach the website.** Intake's records reach the database through
envelopes and the mutation chain (`data generate`, then `data up`; ADR 0033).
Publishing that database to the website is decided as one deliberate step, an
immutable dump plus a `latest.yaml` pointer, but it is not built.

`com/serpapi/landing-page-search` takes a second path. A scheduled GitHub
workflow (`.github/workflows/discover-news.yml`) runs `sources daily`, which:

1. searches for news about officers and matches officer names in the articles
   with its own matcher;
2. mints IDs itself and keeps its state as JSON in a private S3 bucket;
3. writes an HTML page into the `override` folder of the website's S3 bucket;
4. invokes an AWS Lambda function (named by `NEWS_RELEASE_FUNCTION`) with the
   operation `publish-page`, then invalidates the page in CloudFront so the new
   HTML is served.

None of this passes through the database, the source-name mapping or the
mutation chain.

**Supabase.** Intake uses the Supabase CLI to apply migrations
(`supabase/migrations/`, `data reset`). The migrations themselves are plain
PostgreSQL: they use no Supabase schema, role or function.

## Decision

**1. One path in.** Every record reaches the database as an envelope through
the mutation chain. No source writes anywhere else.

**2. One path out.** The website gets data only from a published dump of that
database. Nothing in intake writes to the website's bucket, invokes a website
function, or changes a published page.

**3. News is a source like any other.** `com/serpapi/landing-page-search`
becomes an `acquire` (search results and article text, through service
clients) and a `transform` that emits `CoverageLinks` with officers resolved by
`resolvePersonnel` (ADR 0041). Its records reach the website with the next
publish. The scheduled workflow runs `data acquire` and `data transform`, not
`sources daily`.

**4. Plain Postgres.** Migrations and intake code use only plain PostgreSQL. No
migration, query or test depends on a Supabase-specific schema, role, function
or extension. The existing tooling keeps applying migrations; intake does not
write its own migration mechanism.

## Consequences

- The `sources daily` command, the `daily` phase and the S3 publication code in
  `landing-page-search` (`storage.ts`, `publication.ts`) are removed. Acquire
  keeps reading Search Console traffic to choose which officers to search for.
- Search results lose same-day publication. They appear with the next publish.
- Publishing the database (an immutable dump plus `latest.yaml`) must be built
  before news reaches the website again. It needs its own OpenSpec change.
- The migrations meet rule 4 today; a new migration that breaks it is a defect.

## Alternatives Considered

- **Keep news publishing as a documented exception.** Rejected by the owner:
  an exception means the documents and the code describe two systems, and the
  exception is the pattern the next source copies.
- **Write intake's own migration mechanism.** Rejected by the owner.
