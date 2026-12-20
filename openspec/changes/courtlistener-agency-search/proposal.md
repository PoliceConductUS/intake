## Why

CourtListener is searched by the names of the agency and its city or county among a case's parties. It returns a case when the words appear in different parties, so _Munoz v. Intercontinental Terminals_ came back for many cities it does not name and matched 83 officers.

## What Changes

- From: search the parties for the agency name, and for its city or county.
- To: search the text of cases for the agency name and its usual variants, in the federal courts of the agency's state.
- The city and county searches are removed.
- An officer is linked only when they are a party in the case, under `shared-officer-matching`.
- Cases of every type are included.

## Capabilities

### New Capabilities

- `courtlistener-agency-search`: how cases are found for an agency.

## Impact

- Depends on `shared-officer-matching`.
- Code: `sources/com/courtlistener/www/api/{acquire,transform}.ts`, `src/shared/services/courtlistener-client.ts`.
- Data: a new acquire, then a reset, because intake does not delete links that no longer match.
- ADR 0047 records the rule.
