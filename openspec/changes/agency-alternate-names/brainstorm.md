## Design Summary

An agency can have any number of alternate names: other names that sources or a person have used for it. Intake stores them in a new table, `public.agency_alternate_name`, one row per name, each with the source record it came from. The stored `agency.name` stays the one name readers see. Intake uses the alternate names to match a source's agency name to a stored agency. The CourtListener acquire does not search them (owner, 2026-12-19: "keep agency-alternate-names small"). policeconduct.org shows them on the agency page and gives them to search engines, in its own change.

The owner asked for this on 2026-12-19, for agencies only ("let's limit it to agency only for now"), after `expand-agency-abbreviations` spelled out abbreviations in stored names: a reader or search engine looking for "Hidalgo County CSCD" or "Harris Co. Const. Pct. 4" should still find the agency.

## Alternatives Considered

### Option A: A `text[]` column on `public.agency`

- **Approach**: add `alternate_names text[]` to `agency`.
- **Pros**: no new table; one row read gives every name.
- **Cons**: no place for the source of each name; `data_source_values` records provenance per column, not per array element.
- **Why not**: each name needs its own provenance, the way `location_path_alias` rows have theirs.

### Option B: Read alternate names from `data_source_values` at run time

- **Approach**: treat `data_source_values.name.value` (the source's spelling) as the only alternate name.
- **Pros**: no schema change.
- **Cons**: one name per source, no manual names, and every reader (acquire, matching, the site) would have to dig in JSON; the site would be deciding what an agency's other names are.
- **Why not**: the site must read names from rows, not derive them.

### Option C: A table of alternate names

- **Approach**: `public.agency_alternate_name`, one row per agency and name, with `data_source_values`.
- **Pros**: N names, per-name provenance, plain reads for every consumer; the same shape as `location_path_alias`.
- **Cons**: a migration and a new artifact kind.

## Agreed Approach

Option C. Agencies only; personnel alternate names are out of scope (owner, 2026-12-19).

## Key Decisions

- Two kinds of alternate name: the source's own spelling of a name, which intake records when it differs from the stored name, and names a person adds through `org/policeconduct/manual`.
- The CourtListener acquire does not search alternate names. On 2026-12-19 the CourtListener search was measured on the 50 agencies with the most staff and a random 40 that changed name: searching the original spelling found 0 dockets, and the short form (Dept., Co. and so on) added 3 dockets that name an agency's personnel to the 186 the stored name finds.
- Agency matching in `personnel-resolver.ts:resolveAgency` matches stored names and alternate names, still within the state and still with no match when two agencies share the name.

## Open Questions

- None for the proposal; `design.md` lists the decisions for the owner to confirm.
