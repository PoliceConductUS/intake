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

## Task 1.3: not run (2026-12-23)

`design.md` names no method for a copy of the courtlistener, bpl and gazetteer
transforms' workspace state. `transformSource` opens the
`SourceNameToCanonicalId` ledger and the source call cache on the workspace
root, and writes its completion state before it starts, so a run needs a copy
of `state/intake/namespaces` (27 GB, 6,126,219 files; the courtlistener part
alone is 4.0 GB, 108,059 files), plus each source's state folder
(gazetteer 1.7 GB, 772 files; bpl 12 KB; courtlistener 50 MB) and its
acquired input. The copy was not made. The owner decides the method.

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
