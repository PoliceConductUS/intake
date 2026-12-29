# Verify: faster-data-import

## Task 1.2: counts of one read-only dry import (2026-12-23)

Code 519ff00. Before the run, `ps` and `pg_stat_activity` showed no intake,
test or build process and no client other than Supabase's own on the shared
database. The script called `importArtifacts` with `dryImport` on the
post-license-search Artifacts named by that source's `transform-completion.json`,
with its command folder under `$TMPDIR`, under `sandbox-exec` with every write
under the intake workspace and all outbound HTTP denied. No write was refused.

| Measure                              | Value                   |
| ------------------------------------ | ----------------------- |
| Time (`/usr/bin/time` real)          | 521 s (8.7 min), exit 0 |
| Mutations                            | 0                       |
| `SourceNameToCanonicalId` file reads | 1,832,930 (0 missing)   |
| `ResolvedProperty` file reads        | 180,925 (0 missing)     |
| `BatchLoader` batches                | 2,731                   |
| `BatchLoader` inputs                 | 1,845,056               |
| Time awaiting batch loads, summed    | 47.1 s                  |

## Task 1.3: profiles of three transforms on a copy (2026-12-23)

Code 4cf1cb6. For each source, a folder under `$TMPDIR` got a copy, made with
`cp -cR`, of the command folder of the source's latest acquisition,
`state/<source>/` and `state/intake/namespaces/<source>/`, and nothing else
of the workspace. A transform reads the ledger and the call cache only in its
own namespace, so the rest of `state/intake/namespaces` is not needed. One
source's copy was deleted before the next was made, and the folder was deleted
after the last run.

Each run, from the repository folder:

```
sandbox-exec -f deny.sb mise exec -- env INTAKE_WORKSPACE=<copy> DATABASE_URL=<shared database> \
  node --max-old-space-size=12288 --max-semi-space-size=64 --cpu-prof --cpu-prof-interval 2000 \
  --import tsx src/cli/index.ts data transform <source>
```

`deny.sb` denies every write under the intake workspace and every outbound
connection that is not local. The first attempt set `INTAKE_WORKSPACE` before
`mise exec`, which replaced it with the dev workspace from `mise.toml`; the
sandbox refused that run's first write (`transform-completion.json`), the run
exited 1 after 1.5 s, and nothing was written. No write was refused in the
three runs below. After them the three sources' `transform-completion.json` in
the dev workspace had their earlier times and `command/` had the same number
of folders.

Each transform ran once. A site build and test runs of other work used the
machine at the same time, so the times are higher than a reset's.

| Source                                     | Time (`/usr/bin/time` real) | Exit | Peak memory | Largest costs on the main thread (inclusive)                                                                                                                  |
| ------------------------------------------ | --------------------------- | ---- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `com/courtlistener/www/api`                | 214 s (3.6 min)             | 0    | 1.7 GB      | `resolvePersonnel` 168.5 s; in it `readText` 151.1 s (`isCandidate` 123.0 s, `lastNameLength` 117.6 s), `officersOn` 6.7 s, `savedMatchOf` 4.2 s; idle 23.2 s |
| `net/bpl-orsnapshot/www/public-inquiry-cj` | 196 s (3.3 min)             | 0    | 3.1 GB      | idle 65.8 s; the source's run 111.3 s: `buildEmploymentEpisodes` 51.9 s (`reconstructEmployment` 22.6 s), `node-html-parser` 30.3 s self                      |
| `gov/census/www2/gazetteer`                | 226 s (3.8 min)             | 0    | 10.0 GB     | `addSupplementalPlaces` 111.2 s (`polygon-clipping` 58.6 s and `splaytree` 28.8 s self); garbage collection 42.2 s; `shapefile` 8.9 s                         |

- courtlistener: 37,647 dockets read, 2,707 cases written, 0 texts not asked
  because AI was not reached. Its log's first line is 206 s after the command
  starts and its last line 4 s later.
- bpl: 39 s before the command folder is made, 138 s in the source's own run,
  18 s after the source's last line.
- gazetteer: 177 s before the "Census local jurisdictions" line, 47 s after.

The causes are in `design.md`, causes 5 to 7. The saving of change 4 is set
there at about 0.4 min, from the two resets of task 6.3 (2.8 and 2.4 min).

## Task 6.3: full `data reset --no-acquire` compare (2026-12-23)

Result: identical. The database is the same, and the chain is the same
except the run differences `design.md` allows. The owner ruled
(2026-12-23) that `source.command.name` and the record-file `sha256` that
follows from it are expected run differences, like `sourceArtifactsPath`, and
`design.md` now lists them. Task 6.3 is done.

### Code

Both resets ran from detached temporary worktrees outside the repo folders.
Before each run, `npm ci` passed on Node v26.15.1 (`mise.toml`).

- OLD: f11beb1 (the commit before the faster import), plus only the
  `sources/com/courtlistener/www/api/transform.ts` change of
  `git diff f11beb1 ce5a012`. After the patch, that file is byte-identical to
  the one at ce5a012, and `npm run typecheck` exits 0. The patch carries the
  owner's 2026-12-22 CourtListener rulings: party order, parties left out of
  the copy compare, the one-state rule after matching, and case-content
  conflicts. Without it the OLD code stops in the CourtListener transform.
- NEW: ce5a012 (detached). `src/cli/data/reset.ts` and
  `src/cli/data/acquired-inputs.ts` are byte-identical to f11beb1.

### Commands

Each reset ran with `set -euo pipefail` and its real exit code kept. Before
each run, `ps` and `pg_stat_activity` showed no other intake, test or build
process and no client other than Supabase's own on the shared database. The
environment held `DATABASE_URL` and `AWS_PROFILE` from the intake `.env`, and
`INTAKE_WORKSPACE` set to the dev workspace.

```
mise exec -- env INTAKE_WORKSPACE="$INTAKE_WORKSPACE" npm run --silent cli -- data reset --no-acquire
```

| Run | Start (UTC)          | End (UTC)            | Minutes | Exit |
| --- | -------------------- | -------------------- | ------- | ---- |
| OLD | 2026-12-23T05:29:54Z | 2026-12-23T07:09:38Z | 99.7    | 0    |
| NEW | 2026-12-23T07:14:47Z | 2026-12-23T08:31:44Z | 77.0    | 0    |

Both logs end with
`data reset: rebuilt 10 source(s) and manual records without acquisition.`
Both ran the same 49 steps in the same order and applied chain entries
000001-000019.

### Database

After each reset, every base table of the `public`, `meta` and
`supabase_migrations` schemas was dumped with
`COPY (SELECT * FROM t ORDER BY <all columns>) TO STDOUT`: 39 tables and
2,793,935 rows. The row count of every table is the same.

- 15 tables are byte-identical.
- 23 tables differ only in `created_at` and `updated_at`. Each table defaults
  these columns to `timezone('utc', now())`, so they hold the time of each run.
  With those values masked, every row of these tables matches on every other
  column: `agency`, `agency_arrest_profile`, `agency_personnel`,
  `agency_phone_numbers`, `arrest_profile`, `authority_license`,
  `civil_case_links`, `civil_case_personnel`, `civil_cases`,
  `coverage_link_agency_personnel`, `coverage_links`, `federal_agency`,
  `license`, `license_action`, `licensing_authority`,
  `licensing_authority_explanation`, `location_path`, `personnel`,
  `personnel_education`, `personnel_photo`, `review_links`,
  `review_personnel`, `reviews`.
- `data_mutation_applied` (19 rows): `version` and `parent` are the same.
  `applied_at` (a `now()` default) and `checksum` differ in every row.
  `checksum` is the checksum of the chain entry file, and those files differ
  only as described under Chain.
- The `checkedAt` values inside `civil_cases` JSON are the same in both runs.

Row counts: `meta.approved_edge` 23, `meta.catalog` 35, `agency` 4318,
`agency_alternate_name` 2792, `agency_arrest_profile` 1, `agency_personnel`
217052, `agency_phone_numbers` 6980, `arrest_profile` 330, `authority_license`
55, `civil_case_links` 2708, `civil_case_personnel` 6598, `civil_cases` 2707,
`coverage_homepage_placements` 0, `coverage_homepage_windows` 0,
`coverage_link_agency_personnel` 44, `coverage_links` 574, `data_annotation`
2549, `data_annotation_type` 3, `data_mutation_applied` 19, `federal_agency` 20,
`legacy_data_annotation_evidence` 0, `license` 211186, `license_action` 237841,
`licensing_authority` 51, `licensing_authority_explanation` 2, `location_path`
60399, `location_path_alias` 1490, `location_path_geometry` 60365, `personnel`
163464, `personnel_education` 1803731, `personnel_photo` 1, `reached_record` 0,
`review_links` 11, `review_personnel` 5, `reviews` 3, `site_refresh` 0,
`spatial_ref_sys` 8500, `state_filing_period` 7,
`supabase_migrations.schema_migrations` 71.

### Chain

`data/mutations` from the NEW reset was compared with the NEW reset's
`previous-mutations`. The SHA-256 list of `previous-mutations` matches the
list taken of the OLD chain right after the OLD reset, file for file. Both have the same 584 file names. 25 files differ, in
three kinds of line:

1. `sourceArtifactsPath`: 19 lines, one in each top-level entry. Each names
   the transform's command folder. `design.md` expects this difference.
2. `source.command.name`: 127,036 lines, in 21 files. Each names the command
   that wrote the record: the run's command ID, for example `kf2hswtg9l0d0ni0zne74xb4`
   (OLD) vs `irgbpzajeu1d4hnnr8nxmovz` (NEW) in entry 000002. It differs on
   every run of either code. `design.md` allows it (owner, 2026-12-23).
3. `sha256`: 6 lines in top-level entries. Each is the hash of a record file
   that differs only in (2).

With those three kinds of line masked, all 25 files are the same byte for
byte.

None of the five non-reset commits in f11beb1..ce5a012 (09547e3, 9e156bb,
a24714e, 11d4bee, c2b336d) explains (2). The f11beb1 code writes the run's
command ID there too, so two runs of the OLD code would differ in the same
lines. That second OLD run was not made.

### Other workspace outputs

- `transform-completion.json` of 11 sources differs. Each names that run's
  command folder in `artifactsPath`.
- The OLD run wrote 421 files under `state/intake/namespaces` (CallResult 409,
  BinaryFile 8, DataAnnotation 4) that the NEW run did not write again: the
  NEW run used those saved call results. This explains most of the
  `data generate com/courtlistener/www/api` time (OLD 11.1 minutes, NEW 0.5).

### Per-step minutes

Minutes run from each step's command folder to the next one. The baseline is
the `proposal.md` table.

| Step                                                    | Baseline  | OLD (f11beb1) | NEW (ce5a012)     |
| ------------------------------------------------------- | --------- | ------------- | ----------------- |
| generate `com/site/my/mnitservices/post-license-search` | 18.3, 9.7 | 13.6, 9.0     | 11.1, 8.2         |
| transform `com/courtlistener/www/api`                   | 9.0       | 2.8           | 2.4               |
| generate `com/courtlistener/www/api`                    | -         | 11.1          | 0.5 (saved calls) |
| generate `gov/census/www2/gazetteer`                    | 5.0, 4.5  | 5.4, 4.7      | 4.5, 3.8          |
| transform `gov/census/www2/gazetteer`                   | 4.0, 3.9  | 3.3, 3.3      | 3.8, 3.7          |
| generate `gov/texas/tcole`                              | 4.5       | 5.6           | 4.3               |
| generate `gov/irvingtx/arrests`                         | -         | 3.7           | 2.6               |
| Whole reset                                             | -         | 99.7          | 77.0              |
