## Context

`data reset` (`src/cli/data/reset.ts`) resets the schema, moves `data/mutations` aside to `previous-mutations` in its command folder, then walks the sources in `orderedSourceIds()` order. For each source it replays every retained acquisition (`retainedAcquiredInputs`), oldest first, and for each one runs `data transform`, `data generate` and `data up` in the same process (`runIntake`). After the last `LocationPaths` producer it prepares the manual locations. It ends with `org/policeconduct/manual`.

`data generate` (`generateOneSource` in `src/cli/data/source-pipeline.ts`) is a dry import (`importArtifacts` with `dryImport`): it reads the Artifacts, builds one `DataContext`, diffs each record against the database, writes a `DatabaseMutations` envelope to its command folder, and then `generateEntry` (`src/cli/data/chain.ts`) reads that envelope back fully expanded, stamps `data-mutation/version` and `data-mutation/previous`, and writes it again into `data/mutations`.

### How the times were measured

- Per step: the reset log (`dev/command/2026-12-22T03-19-34-612Z-*/` in the intake workspace), one JSON line per step start. A step's time is the gap to the next line. Each step's own command log splits it further.
- `DatabaseMutations.read` and `.write` of entry 000005 (1,803,845 mutations), into a folder under `$TMPDIR`, with `--cpu-prof`: read 3.5 min, write 2.4 min. The profile is YAML parse (`yaml` parser, lexer, composer) and stringify, with 10% garbage collection, and zod parsing on the main thread.
- `directoryDigest` of the 2026-10-18 post-license-search acquisition (887 MB, 13,789 files, warm cache): 5 s. `Artifacts.integrityDigest` of its Artifacts: 41 s.
- A dry import of the recorded post-license-search Artifacts against the shared database at head, run through `importArtifacts` with its command folder under `$TMPDIR`, under `sandbox-exec` with every write under the intake workspace and all outbound HTTP denied, with `--cpu-prof`: 10.2 min, 0 mutations (the database already holds them). No write was refused, so the run read only. The profile: 53% idle, 11% garbage collection; inclusive, `toMutation` 67 s, `PersonnelEducationUpdate` parse 38 s, `PersonnelEducations` read 15 s, `SourceNameToCanonicalId` read 12 s, `ResolvedProperty` reads and index 11 s.

- The courtlistener, bpl and gazetteer transforms (task 1.3, 2026-12-23, at 4cf1cb6): one `data transform` each, with `--cpu-prof`, with `INTAKE_WORKSPACE` set to a copy under `$TMPDIR`. The copy held only the source's latest acquisition (its command folder), `state/<source>/` and `state/intake/namespaces/<source>/`, made with `cp -cR`. Each run was under `sandbox-exec` with every write under the intake workspace and all outbound HTTP denied, and read the shared database. Each ran once, while a site build and test runs of other work used the same machine, so the times are higher than in a reset. The copy was deleted after the runs.

## Causes per slow step

1. **Sources run more than once.** Reset replays every retained acquisition, as `openspec/specs/data-reset/spec.md` requires, so records that are only in an older acquisition still reach the database. Second and later runs, in all: gazetteer 9.4 min, post-license-search 11.4 min, bpl 23.6 min (7 of its 8 runs), psvproject 2.1 min.
2. **generate post-license-search, 18.3 and 9.7 min.**
   - DataContext diff, 11.4 and 8.2 min. More than half of it is waiting: every record looks up its canonical ID in its own `SourceNameToCanonicalId` file (`stat`, then read and parse), and its `ResolvedProperty` cache file the same way. ADR 0023 forbade a bulk load or a forward cache. Database reads go through `BatchLoader`, one batch at a time.
   - Every record builds and schema-checks a full update envelope (`newPersonnelEducationUpdate`, zod), and then the caller drops it as check-only (`visitMutations` in `data-context.ts`). 38 s of CPU in the profile.
   - `generateEntry`, 4.6 min on run 1: it reads back the 1.8 M mutations it just wrote (3.5 min measured) and writes them again (2.4 min measured), only to add two annotations and the new name.
   - Reading Artifacts, 2.2 and 1.4 min.
3. **generate gazetteer, 5.0 and 4.5 min.** DataContext 2.6 min; then `writeLocationPathGeometryMutationRefs` handles 60,287 geometries 16 at a time, each with its own `readDatabaseRecordByColumn` query, 1.4 min; `generateEntry` 0.6 min.
4. **generate tcole, 4.5 min.** The same DataContext costs as item 2 for 655,015 mutations (3.1 min), and `generateEntry` 0.9 min.
5. **transform courtlistener, 9.0 min.** 2.8 min before the first match result, then 6.2 min matching 37,647 dockets. Profiled in task 1.3, with change 4 built: 214 s. `resolvePersonnel` in `src/cli/transform/personnel-resolver.ts` is 168.5 s of it (79%), and 151.1 s of that is `readText` in `src/shared/names/officer-match.ts`: every party text is compared with every officer of its agencies (`isCandidate` 123.0 s, `lastNameLength` 117.6 s). The saved-match reads (`savedMatchOf`) are 4.2 s, `officersOn` 6.7 s, the source's own code outside matching 3.2 s, idle 23.2 s. The cause is the name comparison, not the saved-match reads. The transform logs its match results only when `resolvePersonnel` returns, 206 s after the command starts, so the log's "before the first match result" is the matching itself.
6. **transform bpl, 6.8 / 4.2 / 2.3 / 2.2 min.** The three full snapshots (45,221 files, 1.5 GB) take the longest. Profiled in task 1.3 on the latest snapshot (1.5 GB): 196 s. 39 s pass before the command folder is made, 138 s in the source's own run and 18 s after its last line. On the main thread 65.8 s (34%) is idle, waiting on file reads. The source's run is 111.3 s of CPU: `buildEmploymentEpisodes` 51.9 s (22.6 s of it `reconstructEmployment` in `src/cli/transform/employment.ts`), and parsing the saved HTML pages with `node-html-parser`, 30.3 s in the parser and about 9 s in its regular expressions.
7. **transform gazetteer, 4.0 and 3.9 min.** Almost all before the source's "Census local jurisdictions" line. Profiled in task 1.3 on the latest acquisition (516 MB): 226 s, 177 s of it before that line. The cause is not the reading of the Census zip files (`shapefile` 8.9 s, `readFeaturesByState` 7.0 s). It is `addSupplementalPlaces` in `sources/gov/census/www2/gazetteer/lib/supplemental-places.ts`, 111.2 s (49%), which clips polygons: 58.6 s in `polygon-clipping` and 28.8 s in `splaytree`. Garbage collection is 42.2 s (19%), and the run's peak memory is 10.0 GB. Writing YAML is 8.0 s on the main thread.
8. **Repeated verification.** Per replay, the acquisition folder is hashed 3 times (transform start and end, generate start) and the Artifacts integrity digest, which reads and schema-checks every artifact, runs twice (transform end, generate start): 41 s each time for post-license-search. A reset-only skip of the repeated checks was measured and removed (task 7.2).
9. **up entry 000005, 4.4 min.** Reading the entry is 3.5 min of it. The chain file format sets that cost; no change proposed.

## Decisions

1. **Write the chain entry from memory, once.** `generateOneSource` passes the in-memory envelope from the dry import to a `generateEntry` that stamps it and writes it into `data/mutations`, with no read from disk. The dry import no longer writes its own copy of the envelope, or the geometry mutation files, into its command folder (owner, 2026-12-22): geometry mutations are inline in the envelope, as the chain entry already holds them. The written entry must match the old one byte for byte; task 2 proves that on fixtures.
2. **Batch the geometry reads.** `locationPathGeometryMutations` (before this change, `writeLocationPathGeometryMutationRefs`) reads the existing `location_path_geometry` rows of each in-flight group through one query. Records are emitted in input order, as now.
3. **One file call per ledger and cache lookup.** `read` and `readReverse` in `src/cli/state/source-name-to-canonical-id/index.ts`, and `readResolvedProperty`, read the file and map `ENOENT` to "missing". A path that exists and is not a file still fails with the same message.
4. **Prefetch saved matches.** `resolvePersonnel` starts the saved-match reads of all its unique queries first, a bounded number at a time, and the existing loop awaits each query's read in query order. A read or parse error still fails the call at the same point of the loop, so the first failing query in query order gives the error.
5. **Keep the serial order.** No parallel transforms, no overlap of generate and up, no change to the order of sources. A transform reads the database and the identity ledger without declaring what it reads, so its output can depend on any earlier source's `data up`.
6. **Measure before changing.** Task 1 adds the timings each change is checked against. A change that does not save time in task 1's measure is dropped from this change.
7. **Skip the schema check of a dropped update** (owner, 2026-12-22). When every operation of an update is a `check`, the facade builds the envelope without the update schema check, because `toDatabaseMutationItems` drops it. An update whose values equal the stored row but fail the update schema is no longer reported.
8. **A forward ledger cache that lasts one command** (owner, 2026-12-22). The `SourceNameToCanonicalId` ledger keeps each forward mapping it reads or writes in memory for the life of the ledger, which one command creates. It caches no miss, and loads nothing in bulk. ADR 0023 is amended to allow it.

## Proof that the output is the same

Decisions 1 and 7 change output on purpose: 1 leaves no envelope or geometry mutation files in the dry import's command folder (an applied import still writes them, as before), and 7 stops reporting a schema failure of an update that is dropped. Every other change keeps the output the same.

- Unit tests per change (tasks 2 to 5, 8 and 9) compare the new output with the old output on the same fixture: the same bytes for chain entries, the same ordered mutation list for the geometry stage, the same results and errors for ledger reads, cache reads and saved matches.
- A full compare (task 6.3): with the owner's go-ahead for the shared database, first run `data reset --no-acquire` on the parent branch's code. Then run `data reset --no-acquire` on this branch. The second reset keeps the first chain as `previous-mutations` in its command folder. Compare every file of `data/mutations` with `previous-mutations`: the same file names and the same bytes, except three kinds of line that differ on every run: the `sourceArtifactsPath` line of each top-level entry, which names the transform's command folder; each `source.command.name` line, which names the command that wrote the record; and the `sha256` line of a top-level entry that hashes a record file differing only in those names (owner, 2026-12-23). Any other difference fails the compare. If a difference also appears between two runs of the old code, stop and report it before relying on the compare.

## Expected savings

| Change                                   | Steps                    | Minutes saved                                                    |
| ---------------------------------------- | ------------------------ | ---------------------------------------------------------------- |
| 1. Chain entry from memory, written once | every non-empty generate | about 2.7 + 1.9 (post-license-search run 1) + about 1.5 (others) |
| 2. Batched geometry reads                | gazetteer generate       | about 1                                                          |
| 3. One file call per lookup              | every generate           | about 0.5 (post-license-search, task 1.2)                        |
| 4. Prefetched saved matches              | courtlistener transform  | about 0.4 (2.8 to 2.4 in task 6.3's two resets; task 1.3)        |
| 7. No schema check of dropped updates    | every generate           | about 1                                                          |
| 8. Forward ledger cache                  | every generate           | measured in task 1                                               |

## Measured on this branch

Small measures on copies under `$TMPDIR`, not on a reset:

- Change 3: 20,000 `SourceNameToCanonicalId` forward reads of distinct keys, warm file cache: `stat` and read 1.2 to 1.3 s, one read 0.93 to 0.97 s.
- Change 8: the same 20,000 keys read again from the same ledger: 6 to 9 ms.
- Change 7: `test/import/artifacts/fixtures/generate-unchanged-education.ts` with 100,000 unchanged records: 5.7 to 6.0 s before, 4.2 s after.

Task 1.2 (2026-12-23), at 519ff00: one dry import of the recorded post-license-search Artifacts, by the method of "How the times were measured" (command folder under `$TMPDIR`, `sandbox-exec` denying every write under the intake workspace and all outbound HTTP). `fs.promises.readFile` and `BatchLoader` were wrapped in the script to count; no source file changed. No write was refused. 8.7 min, 0 mutations.

- `SourceNameToCanonicalId` file reads: 1,832,930, none missing. The forward cache (change 8) already serves the repeated keys, so each read is a distinct key.
- `ResolvedProperty` file reads: 180,925, none missing.
- `BatchLoader` batches: 2,731, holding 1,845,056 inputs (676 a batch). Time spent awaiting the batch loads, summed over batches: 47.1 s.
- Saving of change 3: the change-3 measure (1.2 to 1.3 s against 0.93 to 0.97 s per 20,000 reads) is about 15 µs a read. Over 2,013,855 reads that is about 30 s, so about 0.5 min per post-license-search generate.

Task 1.3 (2026-12-23), at 4cf1cb6: the profiles of causes 5 to 7, by the method of "How the times were measured". Saving of change 4: the saved-match reads now take 4.2 s of the 214-s courtlistener transform. Task 6.3's resets give the step 2.8 min without change 4 and 2.4 min with it, so the saving is about 0.4 min, not the 6.2-min matching phase: that phase is the name comparison, which change 4 does not touch. No change is proposed here for the name comparison, bpl or gazetteer; each needs the owner's decision before code. Change 2 and the reset as a whole are measured in task 6.3.
