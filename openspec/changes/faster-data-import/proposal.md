## Why

`data reset --no-acquire` took 113 minutes on 2026-12-22 (command `2026-12-22T03-19-34-612Z`): `data generate` about 61 minutes, `data transform` about 39 and `data up` about 12. The owner runs it after schema and pipeline changes, so its time is waiting time.

The reset log has one line at the start of each step. Measured per step (minutes, from that log and each step's own command log):

| Step                                                    | Run 1              | Run 2+ | What takes the time (measured)                                                                                                                                                   |
| ------------------------------------------------------- | ------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| generate `com/site/my/mnitservices/post-license-search` | 18.3               | 9.7    | Reading Artifacts 2.2 / 1.4; building the DatabaseMutations envelope 11.4 / 8.2; run 1 only: `generateEntry` reads the 1,803,845-mutation envelope back and writes it again, 4.6 |
| transform `com/courtlistener/www/api`                   | 9.0                | -      | 2.8 before the first match result, then 6.2 matching 37,647 dockets                                                                                                              |
| transform `net/bpl-orsnapshot/www/public-inquiry-cj`    | 6.8, 4.2, 2.3, 2.2 |        | 8 retained acquisitions, 3 of them full 1.5 GB snapshots of 45,221 files                                                                                                         |
| generate `gov/census/www2/gazetteer`                    | 5.0                | 4.5    | DataContext 2.6; geometry mutations 1.4 (60,287 records, 16 at a time, one database read each); `generateEntry` 0.6                                                              |
| transform `gov/census/www2/gazetteer`                   | 4.0                | 3.9    | Inside the source transform, before its "Census local jurisdictions" line                                                                                                        |
| generate `gov/texas/tcole`                              | 4.5                | -      | DataContext 3.1; `generateEntry` 0.9                                                                                                                                             |
| up, entry 000005                                        | 4.4                | -      | Reading the entry's YAML is 3.5 of it (measured below)                                                                                                                           |

Sources run more than once because reset replays every retained acquisition of a source, oldest first (`openspec/specs/data-reset/spec.md`, "Replay retained acquisition history"; `src/cli/data/acquired-inputs.ts`). Gazetteer has the 2025 and 2026 Census files; post-license-search has the 2026-09-27 and 2026-10-18 snapshots; bpl has 8. The second runs are not repeats of the same input: they produced 14,636 and 36,341 mutations.

Measured off the reset, on copies and read-only (details in `design.md`):

- `DatabaseMutations.read` of entry 000005: 3.5 min; `DatabaseMutations.write` of the same envelope: 2.4 min. Both are YAML parse and stringify.
- A dry import of post-license-search against the database at head, under a CPU profile with every workspace write denied: 10.2 min, 53% idle (waiting on file and database reads), 11% garbage collection. The largest code costs: building and schema-checking `PersonnelEducationUpdate` envelopes that are then dropped as check-only (38 s), and one `SourceNameToCanonicalId` file `stat` plus read per record lookup.
- `Artifacts.integrityDigest` of post-license-search: 41 s. Transform runs it when it completes and generate runs it again before importing.

## What Changes

The owner approved this change on 2026-12-22 and answered its five open questions: yes to four, from which changes 6 to 9 come; the fifth, replaying only the latest acquisition in a reset, was declined. Changes 6 and 7 here (design decisions 1 and 7) change output on purpose: the files the dry import leaves in its command folder, and which update schema failures are reported. Every other change keeps the chain the same: the same entries, the same mutations, in the same order, byte for byte except the `sourceArtifactsPath` line of each top-level entry, which names the transform's command folder.

1. `data generate` writes the chain entry from the envelope it built in memory, stamped with its version and predecessor, instead of reading the envelope it just wrote back from disk. Saves the read half of `generateEntry`: about 2.7 min on post-license-search run 1, about 0.9 min on the other large sources.
2. The dry import's geometry stage reads existing `location_path_geometry` rows in batches, one query per in-flight group, not one query per record. Order stays the order of the records. Saves about 1 min of the 1.4 min per gazetteer generate.
3. `SourceNameToCanonicalId` and `ResolvedProperty` reads open the file directly and treat `ENOENT` as missing, instead of `stat` and then read. Half the file system calls per lookup. The size of the saving comes from task 1's counts.
4. The courtlistener personnel resolver reads the saved matches of one call's queries at a bounded concurrency before its in-order loop, instead of one awaited read per query. The loop and its results stay in query order.
5. Task 1 adds timing to the profiled steps first, on copies, so each change is measured against a baseline before and after. The bpl and gazetteer transforms get a profile in task 1 and a change only after the owner sees it.
6. `data generate` writes its envelope once, into `data/mutations`. The dry import no longer writes a copy of the envelope, or its geometry mutation files, into its command folder. Saves about 2.5 min.
7. An update whose every operation is a `check` is built without the update schema check, because it is dropped. An update whose values equal the stored row but fail the update schema is no longer reported. Saves about 1 min.
8. Inside `data reset`, the acquired input is hashed and the Artifacts are digested once per replayed acquisition, when transform records them; transform's end and generate do not check them again. `data transform` and `data generate` on their own keep every check. Saves about 3 min.
9. The `SourceNameToCanonicalId` ledger caches each forward mapping it reads or writes for the one command that created it, with no bulk load and no cached miss. ADR 0023 is amended to allow it.

Not changed: reset still replays every retained acquisition of each source, oldest first; the order of sources; and the steps' serial order. Transforms read the database and the identity ledger without declaring which tables, so running two at once cannot be shown to give the same output. Generate must see the database at the chain head (ADR 0033), so it cannot overlap `data up`.

Expected total: about 10 to 15 minutes of the 113, before task 1's measures.

## Capabilities

### Modified Capabilities

- `data-reset`: generate writes the chain entry it built; reset checks each replayed acquisition's input and Artifacts once; with the same acquisitions, a reset on the new code produces a chain identical to one on the old code.

## Impact

- Code: `src/cli/data/acquired-inputs.ts`, `src/cli/data/chain.ts`, `src/cli/data/index.ts`, `src/cli/data/reset.ts`, `src/cli/data/source-pipeline.ts`, `src/cli/import/artifacts/config.ts`, `src/cli/import/artifacts/facades/entity-facade.ts`, `src/cli/import/artifacts/index.ts`, `src/cli/run-intake.ts`, `src/cli/state/resolved-property/index.ts`, `src/cli/state/source-name-to-canonical-id/`, `src/cli/state/transform-completion.ts`, `src/cli/transform/index.ts`, `src/cli/transform/personnel-resolver.ts`, `src/shared/cli/types.ts`, `src/shared/io/internal/yaml-document.ts`.
- `src/cli/data/README.md`: generate writes its entry once, and the reset's `insideReset` checks.
- `src/cli/README.md`, `src/cli/import/artifacts/README.md`, `src/cli/state/README.md`, `src/cli/state/resolved-property/README.md`, `src/cli/state/source-name-to-canonical-id/README.md` and `src/cli/transform/README.md`: the `insideReset` option, the dry import's in-memory `DatabaseMutations`, the geometry functions and the ledger's forward cache.
- Docs: `docs/adr/0023-contexts-return-mapped-source-ids-never-canonical-ids.md` allows a forward cache that lasts one command.
- Tests: new and changed unit tests for each change, and the chain compare in task 6.3.
- No migration, no schema change, no new dependency, no change to any file format.
