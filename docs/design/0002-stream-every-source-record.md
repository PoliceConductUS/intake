# Stream every source record

> **Status: not started (2026-12-20).** Brainstorm input for a future OpenSpec
> change. Start it after the `shared-officer-matching` pull request merges. It
> is not approved, and nothing here is built.

## The question

Should every source transform stream its records to the runtime, the way the
census gazetteer streams its geometries, in place of returning them all in one
`SourceManifest`?

## What exists today

- A transform returns a `SourceManifest` that holds every record it made. The
  whole set sits in memory until the transform returns.
- One kind is streamed: `LocationPathGeometries`. The gazetteer transform
  passes each geometry to `deps.emit`
  (`sources/gov/census/www2/gazetteer/transform.ts`). The sink
  (`src/cli/transform/emit-sink.ts`) writes each record to its own file under a
  `.records` folder as soon as it arrives, and keeps only a small pointer per
  record. `flush` writes one file of pointers that the manifest then names.
- The streaming came with the config-driven intake redesign (2026-09-30). The
  gazetteer's geometry output is about 1 GB on disk, which would be several GB
  held in memory as one returned manifest.
- The runtime already stops a source that emits a kind it did not declare
  (`src/cli/transform/index.ts`).
- The `config-driven-source-import` spec says a transform "MUST NOT emit
  through an injected callback", which the gazetteer's streaming breaks. How
  the spec states that exception until this change lands is an owner decision.

## Why stream everything

- Memory stays bounded for every large source, not only the gazetteer.
  Personnel education is about 1.8 million rows; arrests and other large
  sources are in the same group.
- One contract for every source is simpler than a rule with one exception.
- The import reads the same output either way: artifact files and the
  pointers to them.

## What has to be solved first

1. **Files per record.** Today's sink writes one file per record. That works
   for tens of thousands of geometries, not for millions of small rows. The
   sink needs to write records in batches, for example one JSON Lines file per
   10,000 records.
2. **Partial output.** A returned manifest is all or nothing. A streamed run
   that fails halfway would leave half its files. The sink should write to a
   staging folder and swap it in only when the transform succeeds, so a failed
   or interrupted run leaves no output and can be run again.
3. **Same key, different content.** The owner's rule of 2026-11-19: one shared
   helper adds a record by key, keeps an identical repeat (counted as
   `repeated row`) and throws on the same key with different content, naming
   both rows. Streaming keeps this by holding only each key and a hash of its
   content in memory.
4. **Accounting.** Row accounting (`read`, `emitted`, `reported`,
   `notSelected`) must still add up when records leave as they are made.
5. **Order.** Output must stay the same for the same input, so streamed files
   are written in a stable order.
6. **Tests.** A returning transform is a plain function a test calls and
   checks. A streaming one needs a test sink that collects records. About 250
   test files would change, so a shared test helper should come first.

## Open questions

- Which transforms gain enough to move first? Measure the peak memory of the
  largest transforms, in a throwaway copy of the workspace through the normal
  CLI, before choosing.
- Do all sources move in one change, or one source at a time with the
  returned manifest kept until the last one moves?
- Does `emit` take one record or a batch?
- Where do the staging folder and the swap live: in the sink, or in the
  transform runtime?
- What replaces the exception in the spec once every kind streams?

## Next step

Measure the largest transforms, then brainstorm this as an OpenSpec change
(`/egm-brainstorm` or `openspec-new-change`) and review it before any code.
