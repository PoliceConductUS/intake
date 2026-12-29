# ADR 0019: Cache Resolved Properties; Validate at the Mutation Boundary

## Status

Accepted

> Extends [ADR 0016](0016-resolve-entity-properties-with-composable-resolvers.md)
> (composable per-property resolvers), [ADR 0009](0009-generate-envelope-types-and-own-yaml-filenames.md)
> (generated envelope specs), and [ADR 0005](0005-use-source-specific-artifact-producers.md)
> (source-specific artifact producers).

## Context

Some entity properties are not supplied by the source — they are **resolved
during import**: an agency's `slug`, `location_path_id`, `latitude`/`longitude`,
and its street `address`/`city`/`zip_code` (which the source may lack entirely).
ADR 0016 made every such property a composable resolver on the entity's facade.

Two needs were left handled by bespoke, coordinate-only code
(`agency-coordinate-cache` + `agency-field-resolution`):

1. **Reuse + manual supply.** Geocoding is expensive and some values cannot be
   derived at all (a PO-box address the geocoder can't place; an agency whose
   source has no address). We need to cache a resolved value and to manually supply a
   value a resolver cannot produce.
2. **A partial model that is still guaranteed complete before the database.**
   A source record legitimately omits resolver-filled fields, so the artifact is
   a _partial_ model. But a database mutation must be complete and valid. Where
   does "valid" get enforced?

This ADR generalizes both, entity-agnostically, and defines exactly where a
resolver-filled field is optional versus required.

## Decision

**1. A generic `PropertyCache` lives in the resolver layer, not per entity.**
`EntityFacade` (`facades/entity-facade.ts`, `resolveThroughCache`), using the
`PropertyCache` interface in `resolver-kit.ts`, routes a **derived** set of
properties through a cache. One file holds a `(entity kind, subject id,
property)`; **inside it, N entries are keyed by the fingerprint of the resolver's
normalized input** (see point 5). Precedence for a cached property:

The cached set is **not hand-marked per resolver.** It is generated:
`RESOLVED_PROPERTIES[kind]` (emitted by the entity-spec generator, = each
entity's `createRequired`) minus `id` — so every resolved-during-import property
is cache-backed automatically the moment it is added to `createRequired`, and
`id` stays ledger-minted, never cached. **Foreign-key fields are deliberately
excluded**: an FK is resolved every run by finding the target facade and awaiting
its id (a same-source find, ADR 0016 #4/#9), never cached — a cached FK could go
stale if the reference or the target's id changed. FK fields are therefore not
in `createRequired`/`RESOLVED_PROPERTIES`, with one exception: `location_path_id`
(Agency, Review, CivilCase) is a foreign key that is resolved from the source's
location text, listed in `RESOLVED_PROPERTIES` and cached. The precedence for a cached property:

> **source value > cache > live resolution**

- A source-provided value wins and is returned untouched — **never written** to
  the cache (the source is authoritative and re-read each run; persisting it
  would risk a later "already has a different value" write conflict).
- With no source value, a cache **hit** (an entry whose fingerprint matches the
  resolver's current input) short-circuits the resolver.
- With no source value and a cache **miss** (no entry for this input), the
  resolver runs live and the result is **written through** as a new entry —
  unless it is `null`/`undefined` (an absent result is never cached, so it cannot
  masquerade as a hit and shadow a later CLI correction).

This deletes the bespoke `agency-coordinate-cache`: coordinates are just one
cached property among several.

**2. The CLI is the canonical method for manual property corrections.**
`cache set <namespace> <kind> <source-id> <property> <value> [--from <input>]`
accepts every declared property. Source-addressed rules use canonical
`PropertyCorrection` IO in namespace workspace state and need no canonical mapping.
There is exactly one active manual rule per
**namespace / kind / source ID / property**. The command forms have these meanings:

| Command option | When the rule applies                             |
| -------------- | ------------------------------------------------- |
| `--from X`     | The incoming typed property value equals X.       |
| No `--from`    | The incoming property is absent or `null`.        |
| `--from null`  | Same as omitting `--from`: absent or `null`.      |
| `--from ''`    | The incoming property is exactly an empty string. |

Matching uses the incoming property at the correction stage, **not a previously
cached resolver result**. Comparison is exact typed equality, without additional
case folding, whitespace normalization, or type coercion. A missing value and an
empty string are distinct. The replacement must satisfy the property's schema.

Evaluation order is:

1. Evaluate the one active manual rule against the incoming property.
2. If it matches, supply the replacement before dependent resolution and stop
   evaluating corrections/cache/resolution for that property. Canonical identity,
   slug ownership, and mutation validation constraints still apply.
3. If it does not match, leave the input unchanged and continue normal processing:
   source value, then reusable cache value, then live resolution on a cache miss.

Rules do not chain: a replacement is not evaluated against another manual rule.
The `--from` and no-`--from` forms **do not coexist** for the same source property.
There is no sequence of conditional rules followed by a default. Setting either
form when a rule exists requires `--force`; it replaces the active rule and
archives the previous entry with a unique `previous-override-N` fingerprint.
Archived entries are history only and are never evaluated. Each entry records
its command ID and timestamp.

For example, a no-`--from` rule supplying latitude fills a missing source latitude
before the coordinate resolver runs. Replacing it with `--from 32 --force`
changes the rule to apply only when the incoming latitude is the number `32`.
A missing latitude no longer matches, and the archived default is not a fallback.

These manual source rules are distinct from reusable automatic resolver outputs,
which remain canonical-entity `ResolvedProperty` cache entries. Existing manual
resolved entries remain effective until explicitly replaced; a forced CLI
replacement retires the old manual entry, preserving its provenance and automatic
entries. Source checkouts never seed either store. Neither mechanism bypasses
canonical identity, slug ownership, or mutation constraints.

Generation applies corrections to source facades before resolving dependent
properties. Transforms do not read corrections or receive a correction hook.
Census records use geography type plus GEOID as source keys; generation derives
paths and aliases from the corrected names and resolved parent records. Original
acquired source bytes are unchanged.

**3. Resolver-filled fields are optional in the artifact spec and required in
the mutation spec.** Validation is explicit (Zod `.safeParse`), and the model is
allowed to be **temporarily incomplete**:

- In the generated base spec (e.g. `AgencySpec`) a resolver-filled field is
  `.optional()` — an artifact may omit it. This is the "resolved during import"
  bucket, declared by `createRequired` in the entity-spec generator.
- In the generated `*Create` mutation spec (e.g. `AgencyCreateSpec`) the same
  field is **required**. `toMutation` parses against this spec, so completeness
  is enforced at the **one guaranteed boundary: mutation generation**. One
  exception: `CivilCase.location_path_id` is resolved but stays optional in
  `CivilCaseCreateSpec`. There is
  no earlier fail point, and read/write do not force completeness — a partial
  artifact is valid to read and hold.

Concretely for Agency: `address`/`city`/`zip_code` are optional in `AgencySpec`
(`agencyAddressText` and `agencyZipCode`) and required in `AgencyCreateSpec`; a required resolver,
cached because the property is listed in `RESOLVED_PROPERTIES.Agency`, fills each from source or cache and fails loud at `toMutation` when
neither supplies it. `state` is the exception — always source-provided, so it
stays required at read (a missing `state` is a source defect that should fail
immediately, not something to correct through the cache).

**4. Source-config emit contract: omit an absent field; emit `null` only to set
a column null.** A source with no value for a field **omits it** (leaves it
`undefined`) — that is the temporarily-absent partial state a resolver or CLI correction then
fills. Emitting `null` is a deliberate instruction to set the column to `null`,
so a resolver-filled/required field must **never** be emitted `null`. (This is
why the artifact spec for these fields accepts _omitted_ but rejects `null`.)

**5. The cache invalidates on input change; the resolver owns the input.** A
cached value is only correct while the input that produced it is unchanged, and
**only the resolver knows what its value depends on** — `latitude`/`longitude`
depend on the address fields, `location_path_id` on the resolved coordinates plus
the address city. So a derived resolver declares a `cacheInput` returning that
**normalized** input; the engine fingerprints it (sha256 of stable JSON) and keys
the entry by it. Re-using the cached value is the default path — an unchanged
input is a hit — and bypassing it requires the input to actually change (the new
fingerprint has no entry, so the value re-resolves and a new entry is appended).
Keeping N entries makes the cache a memoization table: a previously-seen input
(including one contributed by another source) stays a hit.

Only a **genuinely derived** property declares a `cacheInput`: `latitude`,
`longitude`, `location_path_id`, and `LocationPath.path` and
`LocationPathAlias.alias_path` (`path-resolver.ts:childPathResolver`). A cacheable property that declares **none** keeps
a single value keyed by `(subject, property)` alone, and this is **deliberate and
permanent** for two kinds of property — do not add a `cacheInput` to them:

- **Sticky, not derived (`slug`).** A slug, once assigned, must **never** change
  — a corrected name keeps the old slug (the existing-row-slug reuse in ADR 0016
  #4 guarantees this). Fingerprinting a slug by its name would re-derive it on
  rename, the exact opposite of the requirement.
- **Not derived at all (`address`/`city`/`zip_code`).** These are
  source-provided (source > cache); the cache only ever supplies one the source
  lacks. There is no derivation, so there is no input to fingerprint.

Each entry also records **per-entry provenance** — the source record(s) that
resolved this input to this value, keyed by namespace — merged across sources
that agree. It is traceability from a cached value back to its source, and the
hook for detecting cross-source disagreement (two sources, same input, different
value is a resolver-determinism violation and fails loud on write).

## Mandated pattern — and disallowed alternatives

This pattern is the **only** way an entity becomes a database mutation. The
following are prohibited; a reviewer must reject them:

- **No second resolution path.** Every property is derived by its facade
  resolver (ADR 0016). No transform-row resolver, no `prepare*Rows` pass, no
  separate planning pass that resolves values and hands them to a facade. A value
  is resolved once, in the facade, and held in its memo.
- **No startup database reads.** The current-row lookup (`getCurrentById`) is
  **lazy and async** — read at `toMutation`, memoized per id — so the create-vs-
  update decision is made at emission. No bulk `readDatabaseRecordsByIds` /
  pre-loaded `databaseXById` maps at construction.
- **No per-resolver cache opt-in.** Cacheability is derived from
  `RESOLVED_PROPERTIES` (generated). Do not hand-mark a resolver cacheable, and
  do not cache `id` or foreign keys (except `location_path_id`, above).
- **No override escape hatches.** There is no per-entity, per-source, or
  per-property bypass that skips the facade/resolver/cache path or overrides a
  resolved value out-of-band. A source supplies inputs (or a CLI correction supplies a
  resolved value via the cache); it never patches the resolution mechanism.

New entities compose from the same kit; a kind that "needs" one of the above is a
signal the kit is missing a capability, to be added generically — never bypassed.

## Consequences

- One cache mechanism for every resolved property; `agency-coordinate-cache` and
  the coordinate-only `agency-field-resolution` path are removed.
- A saved officer match is not a resolved property. The officer matcher saves it
  in `data transform` as a call result of the transform (ADR 0039, section 7a;
  ADR 0048), because the link is written into the Artifacts, which are source data
  for this cache.
- Adding a new resolved field is uniform: add it to the entity's
  `createRequired` (generator), which lists it in `RESOLVED_PROPERTIES` so the
  facade caches its resolver (`slug` handles its own cache), and
  — if it can be manually supplied — use `cache set`.
- An agency with no source location is a valid partial artifact; it must be
  corrected through `cache set` (address or coordinates) before
  it can become a mutation, else the import fails loud. It is never silently
  dropped, and its officers are never lost to exclusion.
- The guarantee is at `toMutation`, not at artifact read; there is intentionally
  no earlier fail-fast for resolver-filled fields.

## Alternatives Considered

- **Make the columns `NOT NULL` / required in the base artifact spec** (the first
  attempt): rejected — it validates the raw record at read, _before_ resolvers or
  CLI corrections are applied, so a partial artifact is rejected before it can be completed. It
  conflates "the artifact is incomplete" with "the agency is invalid."
- **Keep caching per entity (bespoke coordinate cache):** rejected — it does not
  generalize to address/slug/location-path and duplicates the cache plumbing.
- **Emit `null` for absent fields:** rejected — `null` means "set the column
  null," which a required location field must never be; absence is `undefined`.

## Revisit Trigger

Revisit if resolved properties need per-source cache invalidation beyond
"whatever is on disk wins," or if a resolver-filled field must be enforced
earlier than mutation generation.
