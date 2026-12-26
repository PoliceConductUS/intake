## Why

CourtListener is searched by the names of the agency and its city or county among a case's parties. The search also returns a case when the words appear in different parties, so _Munoz v. Intercontinental Terminals_ came back for cities it does not name and matched 83 officers. The owner wants a case linked to an agency's officers only when the case's complaint names the agency (owner, 2026-12-20).

## What Changes

- From: search the parties for the agency name, and for its city or county.
- To: search the text of complaints for the agency name, its alternate names and its usual short forms, in the federal district courts of the agency's state. A case is kept for the agency only when its complaint, the latest one CourtListener has the text of, names the agency.
- The city and county searches are removed. The parties are not searched.
- Unchanged: an officer is linked only when they are a party in the case, under `shared-officer-matching`.
- Unchanged: cases of every type are included.

## Capabilities

### New Capabilities

- `courtlistener-agency-search`: how cases are found for an agency.

## Impact

- Depends on `shared-officer-matching`, `courtlistener-look-back` (how far back each agency is searched) and `agency-alternate-names` (other names of an agency, stored in `agency_alternate_name`).
- Code: `sources/com/courtlistener/www/api/acquire.ts`, `src/shared/services/courtlistener-client.ts`, and the agency's alternate names in `src/cli/acquire/acquire-data-context.ts`. `src/cli/import/artifacts/facades/complaint-summary-resolvers.ts`: one rule picks the complaint for the search and the summary, so a few summaries can change to another complaint of the same case.
- No migration and no new generated types. New links reach the site with its next release.
- Data: a case whose complaint CourtListener does not have is not linked. In a sample of 200 of the 2,661 linked cases on 2026-12-20, at most 122 had a complaint-related document with text. Those cases come back when someone shares the complaint; asking CourtListener for them is for later (`shared-officer-matching`, Later). The policeconduct.org change `court-documents-help-page`, on its branch `personnel-section-order`, adds the page `/help-center/court-documents/` that asks visitors to help.
- Data: a new acquire, the older acquisitions moved to `backup/command/`, then a reset, because intake does not delete links that no longer match.
- ADR 0047 records the rule. ADR 0022 records that the acquire data context returns alternate names.
