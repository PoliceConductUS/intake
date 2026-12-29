# Verification

- Canonical Supabase migration up applied only `20261010000000_personnel_photo.sql`, after a fresh comparison proved it was the sole pending migration. Existing data was preserved; no reset was run.
- Canonical envelope generation ran against the migrated schema, followed by formatting. Existing AgencyArrestProfile generated behavior remains present.
- `npm run typecheck` and `npm run build`: passed. The shared manual-source append/read implementation now resides under `src/cli/state/manual-records.ts`; the source module re-exports it unchanged so production CLI output can include it.
- `npx vitest run test/cli/personnel-photo.test.ts test/sources/org/policeconduct/manual/manual.test.ts test/import/artifacts/io/database-mutation-envelopes.test.ts`: 23 tests passed.
- `npm run openspec:validate`: 42 items passed.
- `npm run cli -- photo import --help`: verified exact personnel ID, local image and optional verified source URL arguments.
- Root executed the Markham CLI import successfully using the authoritative dev-copy workspace. Source record and bytes are stored. Shared mutation generation/application remains coordinated with identity restoration; no pending unrelated chain entries were applied by this work.
- A full database reset/seed cycle has not been run because preserving existing local data was required. Additive migration and focused shared-pipeline tests cover the scoped feature; reset/seed behavior is unverified.

## 2.3: the Markham photo (2026-12-23)

Read-only, on the shared database at `127.0.0.1:54322`: `personnel_photo` holds one row, for the person with slug `james-markham-v-7635c7`: `image/webp`, 165,452 bytes, `workspace_path` `assets/PersonnelPhoto/4e05f28cc526ab87e60f742ef9ab67d2067a0e18814bd32cc138caa7670f98f2.webp`. The policeconduct.org preview built on 2026-12-23 from `personnel-section-order` at `0ae8d670` serves that person's page, `https://pr-70.preview.policeconduct.org/personnel/james-markham-v-7635c7/`, with the portrait image `/img/personnel-photos/y22f2slwecj6ubefgj2bgg4a.webp`. No reset was run for this check.
