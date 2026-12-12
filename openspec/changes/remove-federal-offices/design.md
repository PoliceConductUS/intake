# Design

## Model

- A **federal agency** (`federal_agency`) is a national organization. The federal source writes it from the curated `federal-agencies.yaml`.
- An **agency** (`agency`) is written by the source that lists it. An agency that belongs to a federal agency has `parent_federal_agency_id` set. Any number of agencies roll up to one federal agency.
- The parent is a reference to an entity another source created, resolved like a `location_path` reference: the agency's source names the federal agency by a source name mapped in its own namespace (`cache canonical-id`), and the standard reference chain resolves it. When the source's data does not name the parent, a `cache set ... parent_federal_agency_id <source name>` correction supplies it.
- No agency row has two writers, so `data_source_values` credits one source per row.

## Federal source

`transform.ts` reads only `federal-agencies.yaml` and returns one artifact, kind `FederalAgencies`. `model.ts` drops `OFFICES_FILE`, `OfficesFileSchema` and `Office`. `intake.source.ts` declares `produces: ["FederalAgencies"]`. The transform's accounting reports agencies only. The source README and tests change to match.

## Selection

Import keeps every valid record (`publish-from-selected-agencies`); publishing selects agencies with `public.selected_agency(as_of)`. Migration `20261212000000_select_federal_parent_agencies_like_others.sql` replaces the function without `parent_federal_agency_id`: an agency with a federal parent is selected by a `Current` row or a `Former` row that ended within its state's filing period, and needs a filing period like any other agency. `federal_agency` rows stay published as reference data. `site_federal_branch` still lists every agency with that parent; an unselected one has no `agency_path`.

## Workspace data

Done with the CLI after the code change, before generate:

1. Delete by hand the 12 TCOLE `PropertyCorrection` files for `name`, `address` and `zip_code` on 509500, 509501, 509503 and 509504 (set on 2026-12-11). `cache unset` sets a field to null; no command removes a correction.
2. `cache canonical-id gov/texas/tcole FederalAgency <source name> <canonical id>` for `federal-bureau-of-investigation`, `united-states-secret-service`, `bureau-of-alcohol-tobacco-firearms-and-explosives` and `drug-enforcement-administration`, with the canonical IDs from the federal source's ledger.
3. `cache set gov/texas/tcole Agency <n> parent_federal_agency_id <source name>` for those four.
4. Delete `offices.yaml` from the federal source's state folder; the federal source no longer reads it.
5. Add the manual `StateFilingPeriod` record `{location_path_id: "/va/", years: 2, citation: "Va. Code § 8.01-243(A)"}`. The TCOLE Drug Enforcement Administration agency is in `/va/` and has only `Former` rows with known ends, so `selected_agency` raises until Virginia has a filing period.

The federal source's `Agency` ledger mappings stay in the workspace. Nothing reads them.

## Existing rows

Intake never deletes. After this change:

- The four TCOLE agencies keep their IDs and slugs. TCOLE's next generate writes its own name, address, ZIP and city back, and the parent correction writes `parent_federal_agency_id`, so every field credits TCOLE.
- The 7 office rows written only by the federal source (Bureau of Prisons, TSA, Coast Guard, CBP, ICE, Marshals Service and Park Police headquarters) are written by no source. Nothing references them: no personnel, phone numbers, arrest profiles or annotations. They leave the database at the next `data reset`, which rebuilds from sources. Until then they keep their pages and their branch listing on the federal agency pages.

## Verification

- The federal source's generate emits no `Agency` mutation.
- The TCOLE generate updates the four agencies to TCOLE values with their parents set, and credits TCOLE for every field.
- A second generate of each source produces no mutation for those four rows.
- `npm run validate` passes.
