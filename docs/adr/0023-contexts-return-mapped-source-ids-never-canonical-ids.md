# ADR 0023: Contexts Return Mapped Source Ids, Never Canonical Ids

## Status

Accepted

> Refines [ADR 0015](0015-isolate-namespaces-and-own-cross-source-identity-at-root.md)
> (source isolation) for the case where a source must reference an intake-owned entity it
> did not create, and corrects [ADR 0022](0022-define-acquire-data-context-responsibilities.md),
> which originally had the acquire context hand a source the canonical id to
> stamp. Applies equally to the import `DataContext` ([ADR 0011](0011-define-data-context-responsibilities.md)).

## Context

A source is isolated behind its namespace (ADR 0015): it knows only its own
namespace-local ids and never an intake **canonical** id. Canonical-id
assignment and the source-id → canonical mapping live in intake-owned state — the
`SourceNameToCanonicalId` ledger (ADR 0016).

But some sources must **reference an entity another source created**.
`courtlistener` discovers federal dockets for agencies that a roster source
imported; each civil-case officer it emits must attach to one of those existing
agencies. The source therefore needs a stable handle for an agency it did not
create and cannot name canonically.

ADR 0022 first solved this by having the acquire context return the agency's
**canonical id** for the source to stamp onto its raw records. That leaks
canonical identity into a source's output, which ADR 0015 forbids: the source
now carries an intake-root id it should never see, and the boundary between
"what the source knows" and "what intake owns" is broken. A later attempt to
launder the id through a computed **fingerprint** (a normalized natural key both
sides recompute) traded the leak for a different flaw — it re-introduced lossy,
name-based resolution at import and required both sides to agree on an exact
normalization.

We need a source to reference an intake-owned entity across phases (acquire →
transform) using only a namespace-local id, resolved through the one resolver path
every other foreign key already uses.

## Decision

Every entity a context returns to a source carries a **namespace-local source
id, never a canonical id**. This holds for both the acquire `AcquireDataContext`
(ADR 0022) and the import `DataContext` (ADR 0011).

- **The source id is an opaque minted cuid**, assigned once per
  `(namespace, kind, canonical)` and recorded in the ledger (ADR 0016) as an
  ordinary forward mapping `source_id → canonical`. It is not derived from the
  entity's contents; there is no fingerprint or natural key to agree on.
- **Resolution is uniform.** A source id a source stamped resolves to its
  canonical id at transform through the ordinary resolver path
  (`findOrCreateCanonicalId` / `ledger.read`) — the same path every foreign key
  uses. There is no per-entity resolver and no name- or fingerprint-based
  matching (ADR 0016: one generic resolver, not entity-specific backends).
- **The reverse mapping is persisted keyed by canonical, so it is a direct
  read — never a scan.** The ledger forbids bulk directory scans (a prior
  design that bulk-loaded every record is deliberately gone and must not
  return). A forward record is keyed by source id (its filename), so
  `source_id → canonical` is a single-file read; the reverse has no such path
  and would require scanning a directory. So **every mint writes two records**:
  the forward record keyed by source id, and a reverse record keyed by the
  canonical id. `canonical → source_id` is then the same direct single-file read
  as forward. Mint writes both records together. Outside mint,
  `restore.ts` and `workspace/migrate-state.ts` write ledger records, and the
  ledger seed (`persistSourceNameToCanonicalIds`, used by
  `seed-from-identity-maps.ts`) writes forward records only.
- **`sourceIdFor(namespace, kind, canonical)`** reads the reverse record; on a
  miss it mints a source id, writes both records, and returns it. Because a
  second request for the same canonical finds the existing reverse record, one
  canonical maps to exactly one source id per namespace — ambiguity cannot
  arise.
- **Live in-memory caches over the persisted records, for one command.** The
  ledger holds a reverse cache: it is updated on every mint and filled on a
  reverse read. The ledger that one command creates also keeps a forward cache
  of every mapping it reads or mints until the command ends (owner,
  2026-12-22). A mapping already in the forward cache is not read from its
  file again. The forward cache never holds a miss, so a record another
  command writes is still found
  (`src/cli/state/source-name-to-canonical-id/index.ts`). Neither is a bulk
  pre-load.

This yields a **round-trip guarantee**: a source that creates an entity passes a
source id to `create`, which maps to a canonical id; any later acquire or transform
call in that namespace hands back that same source id. A source that only
references an entity gets a freshly minted source id on first return, stable
forever after.

### A source resolves database-driven references only through an intake-owned context, in source-id terms

A source resolves a reference to data that lives in the database **only through
an intake-owned context injected into it, and only in source ids** — it never
holds a canonical id and never queries or name-matches the database itself. The
context does all canonical work internally and returns source ids the source may
cache and reuse across the artifacts it emits. Two shapes, each injected into the
phase that needs it:

- **Roster-driven, at acquire** (`agencies(...)`): the acquire context returns
  each agency with its namespace-local `agencyId`. The source stamps it; a
  re-acquire returns the same id (reverse record), so an agency can never map
  differently between acquire, transform, or successive runs. Agencies are pinned by
  id — **never resolved by name**.
- **Match-driven, at transform**
  (`resolvePersonnel([{ record, agencyIds, text, recordDate }])`): the source's
  transform phase calls a resolver injected into it. `record` is the source's
  key of the record the text is in. Scoped by the agency **source ids**, the
  resolver resolves them to canonical agencies, finds the people each text
  names among those rosters, links a person only when officers fit at one
  agency and no other, **decides each match itself** (by the rule of ADR 0041, because the
  accept decision is where the canonical is known), and — **only on a match** —
  mints (or reuses) the source id for that person-at-agency. It saves the match of
  a text under a key of the source, the record and a SHA-256 of
  `textKey(text)`, as each person's result: the source id of each person
  matched and, for each person not matched, the reason (owner, 2026-12-22)
  and, when known, the name (the design's choice); a later
  `data transform` looks it up first, uses it as is with no roster read, name
  reading or AI call, and never matches that text again. A text where nobody
  matched saves nothing and is matched again on the next run. For each text it returns one result per person the text names:
  `{ agencyPersonnelId }`, `no-officer` (with the person's name) or
  `not-a-person`, so one text can
  return links and reasons together. A text with a saved match gets the
  results the first run gave it: a link for each person matched and the
  reason of each person not matched (owner, 2026-12-22). A text it cannot read as people returns
  one reason for the whole text instead: `not-a-person`, `no-officer` (no
  officer of the agencies could fit), `name-unknown` or `ai-not-reached`. The mint
  happens inside this one call: a source-initiated "mint on accept" is
  impossible, because the source has no canonical to identify the officer by. The
  source stamps the returned source ids and skips the case if no text links
  anyone.
- **Identified, at transform** (`linkArrestOfficers({ agencyId, entries })`,
  OpenSpec change `link-arrests-by-badge`): an arrest source gives every
  officer entry of its file (the booking, the role, the badge and the name as
  written, the arrest date, and the TCOLE ID when the source has one). The
  context does three things, all among the officers of that one agency, and
  returns only the source's own IDs and the TCOLE IDs of the source's own
  entries:
  - **The plain case of a badge.** From the whole file it works out, on every
    run, which badges have one holder who is one officer seen with one badge.
    Nothing saves whose a badge is. For such a badge whose officer's row has an
    empty `badge_number`, it returns the row's source id and the badge, so the
    source can emit the partial update; the source never reads `badge_number`.
  - **The filling and its saved match.** An entry with no TCOLE ID gets one
    when its badge, its name, or both name one officer. When the badge names
    one officer and the name another, the entry is the named officer's. A name
    that is no officer's name by the exact-name rule names the officer of the
    name match an earlier run saved for that text. A filled match is saved in the source's call cache under the agency,
    the badge and the name as written, with the officer's source id as the
    value; a later run uses it and works nothing out. An entry that gets no
    officer saves nothing. No saved match is changed or deleted.
  - **The lookup by TCOLE ID.** A TCOLE ID is the source name of the person's
    `Personnel` record in the TCOLE roster's namespace. The context reads that
    mapping as root intake, takes the person's `agency_personnel` row at the
    agency (the row that started last), and returns its source id. A TCOLE ID
    of nobody at the agency stops the transform. The context also reads the
    links that are loaded for the agency's arrests and returns the officer of
    each booking and role by source id; it changes none.

This keeps the deterministic-run boundary honest (ADR 0014): the source performs
no database matching in code it owns; the intake-owned resolver does, behind an
abstraction whose entire surface is source ids. One part is not deterministic:
the resolver can ask AI who a text names, and saves the answer and each match
(ADR 0041). At import each stamped source id resolves to canonical through the
ordinary ledger path; the import performs no database matching.

## Consequences

- Sources never see canonical ids — ADR 0015 isolation holds even for
  cross-source references. The acquire's output carries only namespace-local
  ids.
- One resolver path for every foreign key (the facade + resolver rule): a
  referenced entity's source id resolves exactly like a self-created one. No
  fingerprints, no import-time name resolution, no bespoke
  `resolve…ByFingerprint` method.
- The ledger gains a second record per mapping (a reverse record keyed by
  canonical) and a reverse cache plus a forward cache that lasts one
  command — but **no directory scan and no bulk pre-load**, honoring the
  ledger's standing no-scan rule.
- Acquire and transform are symmetric: both return source ids, and a source id round-
  trips across phases and re-runs.
- Cost is bounded: a mapping is written or read only when a source actually
  references an entity (today `courtlistener` → `Agency`, and the officer roster
  → `AgencyPersonnel`); each lookup is at most one file read, never a scan.
- Forward records written before this ADR have no reverse record. The
  **startup audit** that would backfill the missing reverse files is not built:
  no code does it. The only writers of reverse records are the ledger's own
  mint, `restore.ts` and `workspace/migrate-state.ts`. Until a backfill exists,
  `sourceIdFor` on a pre-existing canonical with no reverse record mints a fresh
  source id rather than recovering the original.

## Alternatives Considered

- **Return the canonical id for the source to stamp** (original ADR 0022):
  rejected — leaks canonical identity into a source's output, breaking ADR 0015.
- **A deterministic fingerprint / natural key as the shared id**: rejected —
  requires both sides to compute an identical normalization, is lossy and
  ambiguous, and re-introduces name-based resolution at import; an opaque minted
  id is exact and needs no agreement on fields.
- **A lazy in-memory reverse index built by scanning the `(namespace, kind)`
  directory**: rejected — it re-introduces the directory scan the ledger
  deliberately removed. Scoping the scan to one namespace and kind narrows it but
  does not honor the "no scan must ever return" rule. Persisting a reverse record
  keyed by canonical keeps every lookup a direct single-file read.
- **A bespoke per-entity resolver** (e.g. `resolveAgencyIdByFingerprint`):
  rejected — entity-specific resolution is a smell; ADR 0016 mandates one
  generic resolver path.

## Revisit Trigger

Revisit if a context must return an entity a source cannot re-resolve by source
id, if the per-mapping reverse record proves too costly at write time (batch or
index it), or if a source ever legitimately needs a canonical id (it should
not — that would signal the isolation boundary is being conflated).
