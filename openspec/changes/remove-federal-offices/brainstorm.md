# Brainstorm

## Outcome

Every agency is written by one source. A federal agency (`federal_agency`) is the national organization; any number of agencies (`agency`) roll up to it through `parent_federal_agency_id`. An agency with a federal parent is an ordinary agency in every other way: it comes from a source that lists it, and it is selected by the same rules as every other agency.

## What the owner found

On the `pr-58` preview, the Texas licensing (TCOLE) agencies for the FBI, Secret Service, ATF and DEA kept changing which source `data_source_values` credited. The owner asked why one agency row had two writers.

## Cause

- The federal source reads a hand-curated `offices.yaml` and emits one `agency` row per office. The 11 offices came from the original seed's federal office rows, kept on 2026-09-30 so their IDs survived when the branch join table was replaced by `parent_federal_agency_id`. No source lists them; 7 of the 11 have no personnel, phone numbers, arrest profiles or annotations.
- On 2026-09-27 (`reconcile-production-agency-roots`) the federal source names `fbi-headquarters`, `usss-headquarters`, `atf-headquarters` and `dea-headquarters` were pointed at TCOLE agencies 509500, 509501, 509503 and 509504. The requirement "Confirmed cross-source federal agency identities" records it. From then on, two sources wrote the same name, city, state, address and ZIP fields of those four rows, and whichever generated last took the credit.
- `public.selected_agency(as_of)` selects any agency with `parent_federal_agency_id`, so the offices, which have no assignments, were published. Once TCOLE agencies got federal parents, the same clause published them regardless of their officers' dates: the reason the Postal Inspection Service page appeared.

## Decision (owner, 2026-12-11)

- The national organization is the federal agency. A headquarters is not a special agency.
- `offices.yaml` should hold nothing but federal organizations; it goes away. The federal source emits only `FederalAgency` records.
- TCOLE agencies are TCOLE agencies. The ones known to belong to a federal agency get `parent_federal_agency_id` through a cache correction, as with `location_path` references: the agency references an entity another source created.

## Rejected

- Making one source the owner of the shared rows, or crediting several sources per field: the rows should never have been shared.
- Restoring the four headquarters mappings to their original IDs: that keeps headquarters as agencies no source lists.
- Excluding the four TCOLE records: `excluded.yaml` cascades to their officers' records.
