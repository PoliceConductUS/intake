## 1. Federal source emits federal agencies only

- [x] 1.1 Remove `offices.yaml` reading and the `Agencies` artifact from `transform.ts`; remove `OFFICES_FILE`, `OfficesFileSchema` and `Office` from `model.ts`; set `produces: ["FederalAgencies"]` in `intake.source.ts`.
- [x] 1.2 Update the source's tests and `README.md` to match.

## 2. A federal parent does not select an agency

- [x] 2.1 Add a migration that replaces `public.selected_agency` without the `parent_federal_agency_id` clause.
- [x] 2.2 Update `test/cli/database/selected-agency.integration.test.ts`: an agency with a federal parent and no rows is not selected.
- [x] 2.3 Update the `publish-from-selected-agencies` spec's "One agency rule selects agencies" and "Selection raises on a missing filing period".

## 3. Workspace data

- [x] 3.1 Delete by hand the 12 TCOLE `name`, `address` and `zip_code` corrections on 509500, 509501, 509503 and 509504.
- [x] 3.2 Map the four federal agency source names in the TCOLE namespace with `cache canonical-id`, and set `parent_federal_agency_id` on the four agencies with `cache set`.
- [x] 3.3 Delete `offices.yaml` from the federal source's state folder.
- [x] 3.4 Add the manual `StateFilingPeriod` record for `/va/` (2 years, Va. Code § 8.01-243(A)).
- [x] 3.5 Delete the federal source's unused office ledger entries (`Agency`, `FederalAgencyBranch`) and its ATF address correction.
- [x] 3.6 Drop the manual `LicensingAuthority` records for `/tx/` and `/or/`; TCOLE and the Oregon source write their own authority records.
- [x] 3.7 Delete the manual source's `excluded.yaml`; its three entries name agencies the manual source no longer emits or references.

## 4. Generate and verify

- [x] 4.1 Generate the federal source; confirm no `Agency` mutation.
- [x] 4.2 Generate TCOLE; confirm the four agencies return to TCOLE values with their parents set and every field credited to TCOLE; no deletes.
- [x] 4.3 Run `data up`; generate both sources again and confirm no mutation for the four rows.
- [x] 4.4 Run `data reset --no-acquire`; confirm exit 0, unchanged agency IDs and slugs except the 7 federal-only office rows, and `selected_agency` returns.
- [x] 4.5 Rebuild and redeploy the `pr-58` preview; check the four agency pages and the federal agency pages.

## 5. Validation

- [x] 5.1 Run `npx openspec validate remove-federal-offices` and `npm run validate`.
