## Why

Agency names are stored as TCOLE publishes them, with abbreviations such as "Harris Co. Const. PCT. 4". Readers see them on every agency page, and the CourtListener acquire misses cases because it looks for the word "county" in the name: Johnson v. Ferguson was left out for this reason. Intake is where names are standardized, and today it expands only "Co. Sheriff" and a final "Dept.".

## What Changes

**Agency name abbreviations**

- From: `expandAgencyAbbreviations` expands "Co." before "Sheriff" and a final "Dept.".
- To: it expands the abbreviations in the `design.md` word table wherever they appear as words, with context rules for "Comm." and "Tech.". "St.", "No." and acronyms stay.
- Reason: reader-facing names, and name-based search and matching that work.
- Impact: about 1,295 of 4,318 agency names change on the next import of their source. Non-breaking for URLs: slugs do not change.

**Slugs**

- No change in behavior: an existing agency keeps its established slug when its name changes. The change adds a scenario and a test for it.

## Capabilities

### New Capabilities

- `agency-names`: how intake spells out abbreviations in agency names.

### Modified Capabilities

- `canonical-slug-preservation`: adds a scenario for a name that changes only by expanding abbreviations.

## Impact

- Code: `src/cli/import/artifacts/case-normalization.ts:expandAgencyAbbreviations` and its tests. Callers are unchanged: `resolver-kit.ts:agencyNameResolver` (every agency name import) and `src/cli/transform/personnel-resolver.ts` (matching a source's agency name to a stored agency).
- Sources: every source that emits Agency records gets name updates on its next `data generate`, mostly `gov/texas/tcole`. The CourtListener, YouTube and Clearinghouse acquires search under the new names on their next run, so their search caches miss for the changed names.
- No Supabase migration, no generated type refresh, no data reset. Production receives the names through `data generate` and `data up`.
- Downstream: policeconduct.org shows names as stored, so about 1,295 agency headings, titles and breadcrumbs change. URLs do not. Any site test that asserts an abbreviated agency name is updated.
