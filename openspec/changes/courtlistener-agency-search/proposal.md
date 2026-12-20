## Why

CourtListener is searched by the names of the agency and its city or county among a case's parties. The search also returns a case when the words appear in different parties, so _Munoz v. Intercontinental Terminals_ came back for cities it does not name and matched 83 officers.

## What Changes

- From: search the parties for the agency name, and for its city or county.
- To: search the text of cases for the agency name and its alternate names and usual short forms, in the federal courts of the agency's state. Search the parties for the same names, and keep a case only when one party has the whole name.
- The city and county searches are removed.
- Unchanged: an officer is linked only when they are a party in the case, under `shared-officer-matching`.
- Unchanged: cases of every type are included.

## Capabilities

### New Capabilities

- `courtlistener-agency-search`: how cases are found for an agency.

## Impact

- Depends on `shared-officer-matching`, `courtlistener-look-back` (how far back each agency is searched) and `agency-alternate-names` (other names of an agency, stored in `agency_alternate_name`).
- Code: `sources/com/courtlistener/www/api/acquire.ts`, `src/shared/services/courtlistener-client.ts`, and the agency's alternate names in `src/cli/transform/source-transform.ts` and `src/cli/acquire/acquire-data-context.ts`.
- No migration and no new generated types. New links reach the site with its next release.
- Data: a new acquire, the older acquisitions moved to `backup/command/`, then a reset, because intake does not delete links that no longer match.
- ADR 0047 records the rule. ADR 0022 records that the acquire data context returns alternate names.
