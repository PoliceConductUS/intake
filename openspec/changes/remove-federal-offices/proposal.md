## Why

Four agency rows (TCOLE agencies 509500, 509501, 509503 and 509504, the FBI, Secret Service, ATF and DEA) are written by two sources, the TCOLE source and the federal source's curated `offices.yaml`. Each generate of either source changes which source `data_source_values` credits. The cause is `offices.yaml`: it turns hand-curated federal offices into agency rows that no source lists, and a 2026-09-27 mapping pointed four of them at TCOLE agencies. The owner decided that a federal agency is the national organization, that agencies roll up to it through `parent_federal_agency_id`, and that the federal source writes federal agencies only.

## What Changes

- **BREAKING (data):** the federal source (`org/wikipedia/en/us-federal-law-enforcement-agencies`) stops reading `offices.yaml` and stops emitting `Agency` records. It emits only `FederalAgency` records from the curated `federal-agencies.yaml`.
- Agencies get `parent_federal_agency_id` from their own source or from a cache correction (`cache set <namespace> Agency <source-id> parent_federal_agency_id <federal agency source name>`), with the federal agency's source name mapped in that namespace by `cache canonical-id`.
- A federal parent no longer makes an agency a selection root. Agencies with a federal parent are selected by open assignments and linked civil cases, like every other agency.
- The requirement "Confirmed cross-source federal agency identities" is removed. The four TCOLE agencies are written by TCOLE alone.
- Workspace data (not code): unset the 12 TCOLE `name`, `address` and `zip_code` corrections set on 2026-12-11 for 509500, 509501, 509503 and 509504; set their `parent_federal_agency_id` corrections; delete `offices.yaml` from the federal source's state folder.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `federal-office-parent`: an agency with a federal parent comes from the source that lists it; the federal source emits no agencies.
- `agency-record-selection`: the federal-parent root clause and the four confirmed federal identities are removed.

## Impact

- **Intake code:** `sources/org/wikipedia/en/us-federal-law-enforcement-agencies` (`transform.ts`, `model.ts`, `intake.source.ts`, `README.md`, tests); agency selection (`src/cli/import/artifacts/agency-graph.ts` and its tests).
- **Database:** intake never deletes, so the 7 office rows written only by the federal source (Bureau of Prisons, TSA, Coast Guard, CBP, ICE, Marshals Service and Park Police headquarters) stay until the next `data reset`, which rebuilds without them. Nothing references them: no personnel, phone numbers, arrest profiles or annotations. Production serves none of the four TCOLE agency URLs today.
- **Website:** no code change. The federal agency page lists the agencies whose parent is that federal agency; after this change those are the source-listed agencies, such as the 15 TCOLE agencies with a federal parent.
- **Related:** `cache canonical-id` (intake `160f777`) maps a federal agency's source name in the TCOLE namespace.
