# ADR 0046: One Write Path to the Website, on Plain Postgres

## Status

Proposed (2026-11-30). Owner's rulings of 2026-11-30: news publishing gets no
exception, and nothing depends on Supabase-specific functionality. Amends
ADR 0035 §5 (reset) and supersedes ADR 0004.

## Context

**Two ways to reach the website.** Intake's records reach the database through
envelopes and the mutation chain (`data generate`, then `data up`; ADR 0033).
Publishing that database to the website is decided as one deliberate step, an
immutable dump plus a `latest.yaml` pointer, but it is not built.

`com/serpapi/landing-page-search` takes a second path. A scheduled GitHub
workflow (`.github/workflows/discover-news.yml`) runs `sources daily`. It
searches for news about officers, matches officer names in the articles with
its own matcher, mints IDs with `createId`, keeps its state as JSON in a private
S3 bucket, writes override HTML pages into the website's site bucket
(`storage.ts: writeOverride`), and calls the website's release function to make
each page visible (`storage.ts: makeVisible`). None of this passes through the
database, the source-name mapping or the mutation chain.

**Supabase.** The schema uses no Supabase feature except installing PostGIS into
an `extensions` schema, but the tooling depends on Supabase:

- Migrations live in `supabase/migrations/`.
- `data reset` runs the `supabase db reset` binary (`src/cli/data/reset.ts`).
- Applied migrations are tracked in `supabase_migrations.schema_migrations`.
  The test database creates that table by hand so the import pipeline's check
  passes (`test/cli/database/intake-postgres.ts`).
- ADR 0004 (never built) planned Supabase environments.

## Decision

**1. One path in.** Every record reaches the database as an envelope through
the mutation chain. No source writes anywhere else.

**2. One path out.** The website gets data only from a published dump of that
database. Nothing in intake writes to website buckets, calls website functions,
or changes a published page.

**3. News is a source like any other.** `com/serpapi/landing-page-search`
becomes an `acquire` (search results and article text, through service
clients) and a `transform` that emits `CoverageLinks` with officers resolved by
`resolvePersonnel` (ADR 0041). Its records reach the website with the next
publish. The scheduled workflow runs `data acquire` and `data transform`, not
`sources daily`.

**4. Plain Postgres.** Migrations are plain PostgreSQL in a folder intake owns.
Intake tracks applied migrations in its own table. `data reset` drops the
database and applies every migration in order, the same way the test database
is built. No intake code, test or migration calls the Supabase CLI or depends on
a Supabase schema, role or extension.

## Consequences

- The `sources daily` command, the `daily` phase and the S3 publication code in
  `landing-page-search` (`storage.ts`, `publication.ts`) are removed. Acquire keeps reading Search Console
  traffic to choose which officers to search for.
- Search results lose same-day publication. They appear with the next publish.
- Publishing the database (an immutable dump plus `latest.yaml`) must be built before news reaches
  the website again. It needs its own OpenSpec change.
- Migrations move out of `supabase/migrations/`, PostGIS is installed the plain
  Postgres way, `supabase` leaves `package.json`, and the migration
  check reads intake's own table. One OpenSpec change.
- ADR 0004 is marked superseded.

## Alternatives Considered

- **Keep news publishing as a documented exception.** Rejected by the owner:
  an exception means the documents and the code describe two systems, and the
  exception is the pattern the next source copies.
- **Keep Supabase for reset only.** Rejected: it keeps a second migration
  tracker and a dependency the schema does not need.
