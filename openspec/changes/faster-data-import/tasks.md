## 1. Baseline measures

- [x] 1.1 Record the per-step times of the 2026-12-22 reset log (`proposal.md` table) as the baseline.
- [x] 1.2 Count, during one dry import of post-license-search run read-only (command folder under `$TMPDIR`, every workspace write denied, as in `design.md`): `SourceNameToCanonicalId` reads, `ResolvedProperty` reads, `BatchLoader` batches and their wait time. Record the counts and times in `design.md` and set the saving of change 3.
- [x] 1.3 Profile the courtlistener, bpl and gazetteer transforms on a copy of their inputs and workspace state under `$TMPDIR`, never the shared workspace. Record the causes in `design.md` causes 5 to 7 and set the saving of change 4. Any change for bpl or gazetteer goes to the owner before code.

## 2. Chain entry from memory (decision 1)

- [x] 2.1 Test first, `test/cli/data/chain.test.ts`: for a small and a chunked (over 5,000 mutations) fixture envelope, the entry written from memory has the same file names and bytes as the entry written by the current read-back path; an envelope of only reads appends nothing.
- [x] 2.2 `generateEntry` takes the in-memory envelope; `generateOneSource` passes it from `importArtifacts`. Remove the read-back path.
- [x] 2.3 Test first: a dry import writes no DatabaseMutations envelope and no geometry mutation files into its command folder, and its geometry mutations are inline (decision 1).
- [x] 2.4 The dry import returns its envelope without writing it; geometry mutations are built inline.

## 3. Batched geometry reads (decision 2)

- [x] 3.1 Test first: for fixture geometries with existing, equal and changed rows, the new stage emits the same ordered mutation list as the current stage, and a database read error still fails the import.
- [x] 3.2 Read existing `location_path_geometry` rows with one query per group of 16 records in `locationPathGeometryMutations`.

## 4. One file call per lookup (decision 3)

- [x] 4.1 Test first: a present record, a missing record, and a path that is a folder give the same results and errors as now, for `SourceNameToCanonicalId` forward and reverse reads and for `readResolvedProperty`.
- [x] 4.2 Read the file directly and map `ENOENT` to missing.

## 5. Prefetched saved matches (decision 4)

- [x] 5.1 Test first, `test/cli/transform/personnel-resolver.integration.test.ts`: the results and their order for a call with saved, unsaved and repeated queries match the current code; an unreadable saved match fails with the same message, for the first failing query in query order.
- [x] 5.2 Read the saved matches of a call's unique queries before the loop, a bounded number at a time.

## 6. Verification

- [x] 6.1 `mise exec -- npx openspec validate faster-data-import --strict`.
- [x] 6.2 The full intake validate chain from `package.json` on the final head.
- [x] 6.3 With the owner's go-ahead for the shared database, run `data reset --no-acquire` on the final head. Compare `data/mutations` with that reset's `previous-mutations` as in `design.md` "Proof that the output is the same". Record the result, and the new per-step times beside the baseline.

## 7. Owner decisions

- [x] 7.1 The owner answered the five open questions on 2026-12-22: yes to four (decisions 1 (envelope written once), 7 and 8 (forward ledger cache) of `design.md`, and the `insideReset` decision, later removed in 7.2); the latest-acquisition-only replay was not approved and was removed (1046ea4). Each answer that changes code becomes its own task here, with a test, before any code.
- [x] 7.2 The owner asked on 2026-12-22 to measure the saving of the `insideReset` decision (check the acquired input and the Artifacts once per reset) before deciding to keep it. Measured: it skipped 214 to 226 s (about 3.6 min) per full reset. The owner chose removal on 2026-12-22: the saving is not worth a boolean behavior flag or a window in which a changed input goes unchecked. The decision, its requirement and its tests are removed; generate again runs the full input snapshot and Artifacts digest checks, and `data reset` runs every check that `data transform` and `data generate` run on their own.

## 8. No schema check of dropped updates (decision 7)

- [x] 8.1 Test first: a facade whose every operation is a `check` emits an update that is not schema-checked and is dropped; an update with a `set` is still schema-checked; the emitted plan is unchanged.
- [x] 8.2 Build a check-only update without the update schema check.

## 9. Forward ledger cache (decision 8)

- [x] 9.1 Test first: a second forward read of the same key in one ledger reads no file; a minted mapping is read back without a file read; a miss is not cached; a new ledger reads the file again.
- [x] 9.2 Add the forward cache to `createSourceNameToCanonicalIdLedger` and amend ADR 0023.
