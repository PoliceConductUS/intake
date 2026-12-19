## Why

An agency has one stored name, but sources, courts and people call it by others: "Hidalgo County CSCD", "Harris Co. Const. Pct. 4", a former name. After `expand-agency-abbreviations` spells out stored names, those other names are no longer on the page or in the database as names. Readers searching for them, search engines, and the CourtListener acquire, which searches court records by party name, miss the agency.

## What Changes

- **New table `public.agency_alternate_name`.** Any number of alternate names per agency, one row each, with the source record that gave it in `data_source_values`. `agency.name` stays the name readers see.
- **Intake records a source's own spelling** as an alternate name when it differs from the stored name in more than letter case, spacing and punctuation.
- **People can add alternate names** through records in `org/policeconduct/manual`.
- **The CourtListener acquire also searches each alternate name** as a party name.
- **Agency matching also matches alternate names** (`resolveAgency` in `src/cli/transform/personnel-resolver.ts`), within the state, with no match when the name fits more than one agency.
- Intake never deletes an alternate name.

## Capabilities

### New Capabilities

- `agency-alternate-names`: what an agency alternate name is, where intake gets it, and how acquire and matching use it.

### Modified Capabilities

None.

## Impact

- Supabase migration in intake: `supabase/migrations/<timestamp>_agency_alternate_name.sql`, and the generated types and entity specs that follow from it (`src/shared/io/entity-specs.ts`, a new `AgencyAlternateNames` envelope).
- Code: the Agency import (the source spelling), the manual source, `sources/com/courtlistener/www/api/acquire.ts:partyNames`, and `personnel-resolver.ts:resolveAgency`.
- Data: no reset. After the migration, `data generate` and `data up` for each agency source write the alternate names (about 1,300 from TCOLE alone). The next CourtListener acquire makes about one more search per agency with an alternate name; results are cached per query.
- Downstream: no policeconduct.org change is needed for intake to use the table. Showing alternate names on agency pages ("Also listed as"), in the agency's JSON-LD `alternateName` and in Pagefind is a separate policeconduct.org change. Nothing on the site changes until then.
- Depends on `expand-agency-abbreviations`.
