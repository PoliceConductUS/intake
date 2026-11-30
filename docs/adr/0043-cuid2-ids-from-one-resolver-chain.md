# ADR 0043: Every ID Is a cuid2 From One Resolver Chain

## Status

Proposed (2026-11-30). Owner's ruling of 2026-11-30: "cuids always, no
natural/meaningful keys ever." Supersedes ADR 0028. Amends ADR 0008 and
ADR 0016 §4.

## Context

Three documents disagree about IDs:

- `AGENTS.md` and ADR 0008: every ID is a cuid2 minted through the source-name
  mapping; natural keys are only evidence.
- ADR 0028: cross-source entities use a natural key as their ID.
- ADR 0016 §4 and the code: an entity can be found by its business key (its
  unique columns, generated as `BUSINESS_KEYS`) and keeps a minted cuid2.

The code follows all three. `resolver-registry.ts` gives these kinds an ID that
is not a cuid2:

| Kind                 | ID today                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| `CivilCase`          | the source's case ID, `court:docket`                                                                      |
| `CivilCasePersonnel` | composed from `civil_case_id` and `agency_personnel_id`                                                   |
| `CoverageLink`       | the normalized URL when the record has no `source_namespace`; a cuid2 otherwise (`coverage-resolvers.ts`) |
| `Review`             | the submission ID                                                                                         |
| `ReviewPersonnel`    | composed from `review_id` and `agency_personnel_id`                                                       |

`AuthorityLicense`, `License`, `ArrestProfile` and `AgencyArrestProfile` are found
by business key and keep a cuid2. `LocationPathAlias` is also marked
`identityKind: "natural"`.
`com/serpapi/landing-page-search` mints cuid2 IDs at run time with `createId`,
outside the source-name mapping (`daily.ts`).

## Decision

**1. Every ID is a cuid2.** This holds for every record type, including join
rows and annotations, and for every producer. No ID is a natural key, a composed
key, a URL, a docket number or a submission ID. Those values are columns and
source names.

**2. One resolver chain finds or mints every ID.** The chain tries each link in
order and stops at the first that answers:

1. **Same run:** a record already resolved in this command.
2. **Source-name mapping:** the persisted mapping from source namespace and
   source name to cuid2 (ADR 0008).
3. **Business key:** a row in the database with the same unique columns, from
   the generated `BUSINESS_KEYS`. This is how two sources that describe the same
   entity converge on one ID. It never replaces link 2; it runs only when link 2
   has no entry, and its answer is written to the mapping.
4. **Mint or fail:** mint a cuid2 and write it to the mapping, or fail for a kind
   that must already exist (a location path, a foreign-key target).

No resolver orders these links its own way, and no kind has a resolver of its
own for its ID.

**3. Only the chain mints record IDs.** Sources, generators and scripts never
call `createId` for a record. The ID of a command folder is not a record ID. A migration that inserts a row checks in its cuid2 literally.

**4. An ID never changes.** A changed ID or slug for an existing record is a
defect. The one exception is the move off the natural-key IDs listed above,
done once by the change that implements this ADR.

## Consequences

- An OpenSpec change gives the five kinds above cuid2 IDs, maps each old ID to
  its new one in the source-name mapping, and removes the composed-ID and
  natural-ID resolvers. Before it runs, it must show which published URLs use
  these IDs and keep each of those URLs working.
- The `civil-case-identities` spec ("no new cuid is minted") is rewritten.
- `com/serpapi/landing-page-search` stops minting. Its records go through the
  mutation chain (ADR 0046).
- An architecture test bans `createId` and `randomUUID` in `sources/**`, and
  ID generation in migrations (already tested).

## Alternatives Considered

- **Natural keys where the source has a stable one (ADR 0028).** Rejected by the
  owner: a natural key carries meaning, meaning changes, and then the ID must
  change.
- **Composed IDs for join rows.** Rejected for the same reason, and because it is
  a second rule to remember.
