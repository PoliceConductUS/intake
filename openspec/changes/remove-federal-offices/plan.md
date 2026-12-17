# Plan

1. Federal source: `transform.ts` reads only `federal-agencies.yaml` and returns `FederalAgencies`; drop the office types from `model.ts`; `produces: ["FederalAgencies"]`; rewrite the transform tests; update `source-order.test.ts` and the source README.
2. Selection: migration `20261212000000_select_federal_parent_agencies_like_others.sql` replaces `public.selected_agency` without the federal clause; update `selected-agency.integration.test.ts`; update the `publish-from-selected-agencies` spec.
3. Commit through the hook (full test suite), then `git town sync`.
4. Workspace data with the CLI: delete the 12 TCOLE correction files by hand; `cache canonical-id` the four federal agency names in the TCOLE namespace; `cache set` the four parents; back up and remove `offices.yaml` from the federal source's state folder; add the Virginia `StateFilingPeriod` manual record.
5. Apply the new migration to the local database; generate the federal source and TCOLE; check the mutations; `data up`; generate again and confirm no mutation for the four rows.
6. Rebuild and redeploy `pr-58`; check the four TCOLE agency pages, the federal agency pages and the live checks.
