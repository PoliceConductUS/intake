## Why

ID assignment has one chain: same run, then the source-name mapping, then mint or fail (`AGENTS.md`, ADR 0008, ADR 0043). The code adds a database query to that chain. When the mapping has no entry, `findIdByBusinessKey` (`src/cli/import/artifacts/data-context.ts`) selects a row with the same unique columns and takes its ID. `AuthorityLicense`, `License`, `ArrestProfile` and `AgencyArrestProfile` use it through `facadeBusinessKeyIdResolver`, and `CoverageLink` uses it by `normalized_url`. The owner ruled on 2026-12-01 that IDs are never looked up in the database.

## What Changes

- **Breaking:** ID assignment never queries the database. The database link is removed from the chain, and `findIdByBusinessKey` and `CurrentRowReader.getByColumns` are removed.
- A record whose mapping has no entry gets a new cuid2. If the database already holds a row with the same unique columns, the write fails on that unique constraint, loudly. Restore the original ID with `data restore-identity`.
- `CoverageLink` with a `source_namespace` gets its ID from the source-name mapping, or a new cuid2.

## Capabilities

### Modified Capabilities

- `business-key-identities`: the requirement "Business-key identities survive database resets" no longer consults the database.

## Impact

Affected code: `src/cli/import/artifacts/resolver-kit.ts`, `data-context.ts`, `current-row-reader.ts`, `facades/coverage-resolvers.ts`. Tests that seeded a database row to supply an ID now seed the mapping.

No migration, generated type or downstream app contract changes. A workspace whose mapping lacks an entry for a row already in the database fails on the next `data generate` for that row instead of reusing the row's ID.
