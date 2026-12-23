## 1. Owner decision

- [x] 1.1 The owner decides (2026-12-20) the `lastmod` of the training page, the former OPEN 1 of `design.md`, now decision 6. Record the decision and date in `design.md` decision 6, and replace the `lastmod` sentence of the requirement "Personnel training routes have page_path rows" with the decided rule.

## 2. Migration

- [x] 2.1 New migration `supabase/migrations/<timestamp>_personnel_training_topic.sql`, with a header comment that names this change and why the views are dropped and created again.
- [x] 2.2 `create index personnel_education_personnel_id_idx on public.personnel_education (personnel_id)` (decision 7).
- [x] 2.3 Drop, by name, in one statement and without cascade, the views in the table of `design.md` decision 2.
- [x] 2.4 Create `page_path` as in `20261209000000_federal_topic_page_path.sql`, with the `training` value in `personnel_topic` (decision 3) and the `lastmod` recorded in decision 6. Update its row comment to list personnel `training/`, with the exception to its status sentence: the `training/` row counts every `personnel_education` row and takes the person's `status`.
- [x] 2.5 Create `site_topic_page` as in `20261214000000_license_action_details.sql`, with `('training')` in the value list and the `when 'training'` per-row course count before the inner `else` of the `when 'Personnel'` branch (decision 5). `20261220000000` created it with a joined `course` CTE count; `20261222000000_site_topic_page_course_count.sql` recreates it with the per-row count. Its header comment adds "personnel training: count of `personnel_education` rows".
- [x] 2.6 Create every other dropped view and all indexes unchanged from the source in decision 2. Diff each against its source and record that nothing differs other than the 2.4 and 2.5 view changes, the 2.2 index, and updated comments. Recorded 2026-12-20: 16 views identical to their source; `site_personnel_page`, `site_licensing_authority_page` and `site_licensing_authority_count` differ in whitespace only (line breaks from `sqlfluff fix`, so the migration lints clean); `page_path` and `site_topic_page` differ only by the decision 3, 5 and 6 changes, their comments, and line breaks from `sqlfluff fix` in `agency_topic` and `personnel_topic`.

## 3. Tests

- [x] 3.1 `test/cli/database/page-path.integration.test.ts`: add to the fixture, people before courses so the foreign key holds: p-t joins the existing `personnel` and `agency_personnel` inserts (currently lines 51-54 and 61-69), and after the existing inserts (currently after line 83) come two inserts into `public.personnel_education(id, personnel_id, name)`: the p-sx `generate_series` insert, and one VALUES insert for `pe-t-1`, `pe-t-2`, `pe-b-1`, `pe-b-2`, `pe-u-1` and `pe-u-2`, each with a `name`:
  - p-sx (published): `insert into public.personnel_education(id, personnel_id, name) select 'pe-sx-' || n, 'p-sx', 'Course ' || n from generate_series(1, 120) as n`;
  - p-c (published): none;
  - p-t, a new person published with no published review or civil case: `personnel` row `('p-t','Ty','p-t')`, its only `agency_personnel` row `('ap-t','agency-c','p-t','Officer','2020-01-01',null,null,'[]')` (Current at the as-of date 2026-12-03), and courses `pe-t-1` and `pe-t-2`. `site_state_map` `/tx/` `listed_personnel_count` becomes 3; no test asserts it;
  - p-b (aged out): rows `pe-b-1` and `pe-b-2`;
  - p-u, the existing fixture person outside `reached_record` (`path` null in `site_personnel_page`): rows `pe-u-1` and `pe-u-2`.
- [x] 3.2 Assert the scenarios of "Personnel training routes have page_path rows" and "site_topic_page counts a person's courses": p-sx has a published `training/` row with `record_count` 120 (an integer); p-t has a published `training/` row with `record_count` 2; p-c has none; p-b's row is `aged_out` and absent from `site_topic_page`; p-u has none.
- [x] 3.3 Assert the `lastmod` of the `training/` row as recorded in decision 6.
- [x] 3.4 The first test's full ordered `page_path` list gains exactly `/personnel/p-b/training/` (`aged_out`) after `/personnel/p-b/civil-cases/`, `/personnel/p-sx/training/` (`published`) after `/personnel/p-sx/reports/`, and p-t's `/personnel/p-t/` (`published`) and `/personnel/p-t/training/` (`published`) in path order. p-t also changes three assertions in that file: the `site_personnel_listing` list (currently line 505) `[p-c, p-sx]` becomes `[p-c, p-sx, p-t]`; the `site_personnel_state_count` `/tx/` count (currently line 515) goes from 2 to 3; the `site_personnel_page` list (currently lines 742-748) gains `{ personnel_id: "p-t", path: "/personnel/p-t/" }` between p-sx and p-u. Every other test under `test/cli/database/` passes unchanged; `site-page-views.integration.test.ts` is unaffected because its fixture has no `personnel_education` rows; its topic counts (published 17, aged_out 4) stay the same.

## 4. Verification

- [x] 4.1 `mise exec -- npx openspec validate publish-training-topic --strict`.
- [x] 4.2 The full intake validate chain from `package.json` on the final head. Its integration tests build a fresh database with every migration applied in filename order (`startMigratedDatabase`, called from `test/cli/database/intake-postgres.ts`). Recorded 2026-12-22 (UTC) by the pre-commit hook (`scripts/git-hooks/pre-commit`, which runs `npm run validate`) on c76968e, the last commit that changes code or SQL, after migration `20261222000000`: exit 0; 255 test files and 3,601 tests passed, none failed; its `openspec validate --all` step valid. The hook passed again on 4c0c9b8. `openspec validate publish-training-topic --strict`, run by hand on 4c0c9b8: valid.
- [ ] 4.3 After the migration reaches the shared database through the normal path, run a refresh right away, before any site build: the views are created `with no data`, so a build before the refresh fails. Record in this change folder's `verify.md` (create it) how long `refresh_site_projections` took, against the last refresh before the migration. Then, read-only: every published person with `personnel_education` rows has a `training` row in `site_topic_page` whose `record_count` equals their course count. Record the counts.
- [ ] 4.4 Right after the 4.3 refresh, with no course changes in between, the policeconduct.org `personnel-training-pages` build passes against that database.

## 5. Docs

- [ ] 5.1 After 4.3 and 4.4 pass and the change merges, archive it (`openspec archive publish-training-topic`), which updates `openspec/specs/publish-from-selected-agencies/spec.md`.
- [x] 5.2 Correct only the README or ADR lines that list the personnel topics as `reports/` and `civil-cases/`.
