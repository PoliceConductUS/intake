## Why

An agency has one stored name, but sources, courts and people call it by others: "Hidalgo County CSCD", "Harris Co. Const. PCT. 4", a former name. After `expand-agency-abbreviations` spells out stored names, those other names are no longer on the page or in the database as names. Records from other sources that use those spellings no longer match the agency, and readers and search engines looking for them miss it.

## What Changes

- **New table `public.agency_alternate_name`.** Any number of alternate names per agency, one row each, with the source record that gave it in `data_source_values`. `agency.name` stays the name readers see.
- **Intake records a source's own spelling** as an alternate name when it differs from the stored name in more than letter case, spacing and punctuation.
- Names a person enters by hand are delayed (owner, 2026-12-19). Every alternate name comes from a source.
- (Replaced by `courtlistener-agency-search`: the acquire searches the stored name, the alternate names and the short forms of the stored name in complaint text, and `partyNames` is removed.) History: **the CourtListener acquire did not search alternate names.** On 2026-12-19 the CourtListener search was measured on the 50 agencies with the most staff and a random 40 that changed name: searching the original spelling found 0 dockets, and the short form (Dept., Co. and so on) added 3 dockets that name an agency's personnel to the 186 the stored name finds.
- **Agency matching also matches alternate names** (`resolveAgency` in `src/cli/transform/personnel-resolver.ts`), in the caller's state, when the caller gives one, with no match when the name fits more than one agency.
- Intake never deletes an alternate name.

## Capabilities

### New Capabilities

- `agency-alternate-names`: what an agency alternate name is, where intake gets it, and how matching uses it.

### Modified Capabilities

None.

## Impact

- Supabase migration in intake: `supabase/migrations/<timestamp>_agency_alternate_name.sql`, and the generated types and entity specs that follow from it (`src/shared/io/entity-specs.ts`, a new `AgencyAlternateNames` envelope).
- Code: the Agency import (the source spelling) and `personnel-resolver.ts:resolveAgency`.
- Data: no reset. After the migration, `data generate` and `data up` for each agency source write the alternate names (about 1,300 from TCOLE alone).
- Downstream: no policeconduct.org change is needed for intake to use the table. Showing alternate names on agency pages ("Also listed as"), in the agency's JSON-LD `alternateName` and in Pagefind is a separate policeconduct.org change. Nothing on the site changes until then.
- Depends on `expand-agency-abbreviations`.
