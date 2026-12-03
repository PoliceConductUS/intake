## Implementation

- [x] `test/requests/cli.test.ts`: request evidence is under `state/<source>/RecordsRequest/`.
- [x] `RequestStore` takes the source's state folder from the command; `responses.ts` saves only a matched email, in that source's folder.
- [x] `src/cli/requests/README.md` and `docs/records-requests.md` name the new folders.
- [x] `src/shared/workspace-layout.ts` builds every workspace path; `InitialAgencyRoots`, property corrections, call results, resolved properties, the source-name mapping, command folders and source state use it.
- [x] `test/architecture.test.ts`: no workspace path is built outside that module (the old-workspace reader `migrate-state.ts` excepted).
- [x] Correct the four `artifacts-database-import` requirements.

## Validate

- [x] Run `npm run validate`, including OpenSpec validation. No migration or loaded data changes.
