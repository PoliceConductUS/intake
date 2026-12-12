## 1. Federal source emits federal agencies only

- [ ] 1.1 Remove `offices.yaml` reading and the `Agencies` artifact from `transform.ts`; remove `OFFICES_FILE`, `OfficesFileSchema` and `Office` from `model.ts`; set `produces: ["FederalAgencies"]` in `intake.source.ts`.
- [ ] 1.2 Update the source's tests and `README.md` to match.

## 2. A federal parent is a reference, not a selection root

- [ ] 2.1 Remove the `FederalAgency` → `Agency` edge from `AGENCY_GRAPH_EDGES` in `src/cli/import/artifacts/agency-graph.ts`.
- [ ] 2.2 Update the selection tests: an agency with a federal parent and no open assignment or linked civil case is not a root; its federal agency is retained as reference data.

## 3. Workspace data

- [ ] 3.1 Unset the 12 TCOLE `name`, `address` and `zip_code` corrections on 509500, 509501, 509503 and 509504.
- [ ] 3.2 Map the four federal agency source names in the TCOLE namespace with `cache canonical-id`, and set `parent_federal_agency_id` on the four agencies with `cache set`.
- [ ] 3.3 Delete `offices.yaml` from the federal source's state folder.

## 4. Generate and verify

- [ ] 4.1 Generate the federal source; confirm no `Agency` mutation.
- [ ] 4.2 Generate TCOLE; confirm the four agencies return to TCOLE values with their parents set and every field credited to TCOLE; no deletes.
- [ ] 4.3 Run `data up`; generate both sources again and confirm no mutation for the four rows.
- [ ] 4.4 Rebuild and redeploy the `pr-58` preview; check the four agency pages and the federal agency pages.

## 5. Validation

- [ ] 5.1 Run `npx openspec validate remove-federal-offices` and `npm run validate`.
