# ADR 0043: Every ID Is a cuid2 That Only Root Intake Assigns

## Status

Proposed (2026-11-30). Owner's rulings of 2026-11-30 and 2026-12-01: "cuids
always, no natural/meaningful keys ever"; cuid2 IDs are internal to root
intake, and no source uses or assigns one; an ID that arrives with a source
record is a source-specific ID. Supersedes ADR 0028. Amends ADR 0008 and
ADR 0016 §4.

## Context

Three documents disagree about IDs:

- `AGENTS.md` and ADR 0008: every ID is a cuid2, found or minted through the
  source-name mapping (source namespace plus the source's own name for the
  record); natural keys are only evidence.
- ADR 0028: cross-source entities use a natural key as their ID.
- ADR 0016 §4: an existing row can also be found by its unique columns. The code
  generates these columns per kind as `BUSINESS_KEYS` and uses them to find an
  existing row before minting.

The code follows all three. `resolver-registry.ts` gives these kinds an ID that
is not a cuid2:

| Kind                 | ID today                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| `CivilCase`          | the source's case ID, `court:docket`                                                                      |
| `CivilCasePersonnel` | composed from `civil_case_id` and `agency_personnel_id`                                                   |
| `CoverageLink`       | the normalized URL when the record has no `source_namespace`; a cuid2 otherwise (`coverage-resolvers.ts`) |
| `Review`             | the submission ID                                                                                         |
| `ReviewPersonnel`    | composed from `review_id` and `agency_personnel_id`                                                       |

`AuthorityLicense`, `License` and `ArrestProfile` keep a cuid2 but are found by their unique columns before one is minted.
`LocationPathAlias` is marked `identityKind: "natural"`.
`com/serpapi/landing-page-search` mints cuid2 IDs itself with `createId`,
outside the source-name mapping (`daily.ts`).

## Decision

**1. Every ID is a cuid2, and only root intake assigns it.** This holds for
every record type, including join rows and annotations. No ID is a natural key,
a composed key, a URL, a docket number or a submission ID. No source assigns,
reads or returns a cuid2.

**2. An ID from a source is a source ID.** It is the record's source name in
the source-name mapping (ADR 0008). When it also means something to a reader,
such as a docket number, it is stored in a column as well. It is never the
record's ID.

**3. Assigning an ID has one chain.** For each record, root intake tries, in
order:

1. **Same run:** the record was already resolved in this command.
2. **Source-name mapping:** the source namespace and source name have a cuid2.
3. **Mint or fail:** mint a cuid2 and write it to the mapping, or fail for a
   kind that must already exist (a location path, a foreign-key target).

Nothing else assigns an ID. No kind has its own resolver for its ID.

**4. Finding which officer or agency a row names is a separate step.** That is
matching (ADR 0041): `resolvePersonnel` and `resolveAgency` return the existing
record's reference. Matching never assigns an ID, and ID assignment never
matches on columns.

**5. An ID never changes.** A changed ID or slug for an existing record is a
defect. The one exception is the move off the IDs listed above, done once by
the change that implements this ADR.

## Consequences

- An OpenSpec change gives the five kinds in the table cuid2 IDs, maps each old
  ID to its new one in the source-name mapping, and removes the composed-ID and
  natural-ID resolvers. Before it runs, it must show which published URLs use
  these IDs and keep each of those URLs working.
- The same change removes the lookup by unique columns (`BUSINESS_KEYS`) from ID
  assignment. `AuthorityLicense`, `License` and `ArrestProfile`
  get their IDs from the source-name mapping. Where two
  sources describe the same record today, the change lists each case and stops
  for a decision; it adds no rule of its own.
- The `civil-case-identities` spec ("no new cuid is minted") is rewritten.
- `com/serpapi/landing-page-search` stops minting. Its records go through the
  mutation chain (ADR 0046).
- An architecture test bans `createId` and `randomUUID` in `sources/**`. ID
  generation in migrations is already tested.

## Alternatives Considered

- **Natural keys where the source has a stable one (ADR 0028).** Rejected by the
  owner: a natural key carries meaning, meaning changes, and then the ID must
  change.
- **Composed IDs for join rows.** Rejected for the same reason.
- **Find an existing row by its unique columns before minting.** Rejected by
  the owner: it mixes matching into ID assignment.
