# internal

## Overview

YAML document reading, parsing, writing, and digesting shared by every
envelope IO. The envelope IO modules in [`../`](../README.md), both
hand-written and generated, and the envelope IO
under `src/cli/` (state and mutation envelopes) call these functions to read,
parse, and write YAML files. Five modules in `../` also use
`node:fs/promises` directly: `../excluded-records.ts` uses it with `yaml` for
`excluded.yaml`, which is not an envelope; `../RecordsRequest.ts` calls
`rename` itself to replace the file it wrote; `../BinaryFile.ts` makes the
folder, writes, renames and stats the file; `../CallResult.ts` stats before
every write; and `../property-corrections.ts` reads folders and stats files. The functions return an untyped
document; the calling IO validates it against that kind's schema.

## Interface

- `yaml-document.ts:parseYamlDocument(filePath, contents, label)` parses YAML
  text on the calling thread and returns the document as plain JSON data
  (`unknown`).
- `yaml-document.ts:readYamlDocumentFile(filePath, label)` reads a file as
  UTF-8 and returns `{ contents, document }`: the raw text and the parsed
  document.
- `yaml-document.ts:withPreReadYamlDocumentFile(filePath, file, fn)` runs `fn`
  with `file` (a `{ contents, document }` already read from `filePath`) served
  by `readYamlDocumentFile` for that path, so a typed reader parses the
  caller's text instead of reading the file again.
- `yaml-document.ts:writeYamlDocumentFile(filePath, value)` serializes `value`
  to YAML, writes it, and returns the written text.
- `yaml-document.ts:readYamlDocumentDigest(filePath, label)` reads and parses
  a file and returns `sha256:<hex>` of its raw text, using
  `../resource.ts:yamlDigest`.

## Invariants

- `yaml-document.ts:parseYamlDocument` throws
  `<label> YAML is malformed: <filePath>: <parser error message>` on the first
  YAML parse error; it never returns a partial document.
- `yaml-document.ts:parseYamlDocument` parses with `uniqueKeys: false`, so a
  duplicate map key is not rejected here.
- `yaml-document.ts:readYamlDocumentFile` throws
  `<label> is not a file: <filePath>` when the path is a directory (`EISDIR`)
  and `<label> is not readable: <filePath>` for any other read failure.
- `yaml-document.ts:readYamlDocumentDigest` parses the file before digesting,
  so a malformed file fails instead of producing a digest.

## Side Effects

- `yaml-document.ts:readYamlDocumentFile` reads a file from disk
  (`readFile`).
- `yaml-document.ts:writeYamlDocumentFile` creates the parent directory
  recursively (`mkdir`) and writes or overwrites the file (`writeFile`).
- `yaml-document.ts` starts one shared pool of `worker_threads` workers (the
  number of cores less one, at least one) the first time a file is parsed.
  `readYamlDocumentFile` parses on a worker; `parseYamlDocument` parses on the
  calling thread. A document of 5,000 nodes or more
  (`WORKER_THRESHOLD_NODES`) is serialized on one; a smaller one is serialized
  on the calling thread.
- `yaml-document.ts:withPreReadYamlDocumentFile` keeps a file the caller has
  already read in an `AsyncLocalStorage`, and `readYamlDocumentFile` returns
  it for the same path while the callback runs, without reading the file
  again.

## Verification

- Run: `npx vitest run test/shared/io`
