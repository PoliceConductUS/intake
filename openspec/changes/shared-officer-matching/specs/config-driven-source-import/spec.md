## ADDED Requirements

### Requirement: Transform of an older acquisition

`data transform <source> --acquisition <folder>` SHALL read that completed acquisition of the source, and SHALL NOT change which acquisition is the latest. `data generate` SHALL refuse the result unless that acquisition is the latest.

#### Scenario: Older acquisition

- **WHEN** an acquisition that is not the latest is transformed
- **THEN** its Artifacts are written, the latest stays the latest, and `data generate` refuses them

#### Scenario: No source, or one without acquisitions

- **WHEN** `--acquisition` is given without a source, or for a standalone source (one with no acquisitions, such as submissions)
- **THEN** the command fails and transforms nothing

#### Scenario: Folder that is not a completed acquisition of the source

- **WHEN** `--acquisition` names such a folder
- **THEN** the command fails, transforms nothing, and the last completed transform can still be generated

## MODIFIED Requirements

### Requirement: Source modules are deterministic

`transform` MUST be deterministic for its inputs: the same input bytes MUST produce the
same returned manifest, with no dependence on network access, wall-clock time, or
randomness. The one exception is the shared officer matcher, which can ask AI for the
names in a text, and saves each answer and each match. A saved answer and a saved match
MUST give the same result each time.

#### Scenario: run is deterministic

- **WHEN** the same input paths are processed twice and no text needs AI
- **THEN** `transform` returns the identical manifest both times

#### Scenario: Names read by AI

- **WHEN** the same input is processed twice and every text that needs AI has a saved answer
- **THEN** AI is not asked and `transform` returns the identical manifest both times

#### Scenario: Officers changed after a match

- **WHEN** the same input is processed twice, a person was matched in the first transform, and before the second transform another officer who fits better is added to the database
- **THEN** the second transform links the saved officer and returns the identical manifest

#### Scenario: Name not read yet

- **WHEN** a text has no saved answer in one transform and gets one in the next
- **THEN** the manifest of the next transform can have a link that the first did not have, and it is imported

### Requirement: Source Module Contract

`sources/<source-id>/intake.source.ts` MUST declare a source, with any of
`acquire`, `transform`, `request` and `daily`. `transform` (deterministic, see
"Source modules are deterministic") MUST read the CLI paths and **return** its
records in a `SourceManifest`, except `LocationPathGeometries`, which the runtime
streams through `deps.emit`; it MUST NOT import, assign canonical ids or write to
the database. The runtime MUST fail before transforming when the source declares
no `transform`.

#### Scenario: run returns a manifest the runtime imports

- **WHEN** a source's `transform` reads its input and returns a `SourceManifest` of the
  records it generated
- **THEN** the runtime hands that returned manifest to the existing import pipeline

#### Scenario: Geometries are streamed through deps.emit

- **WHEN** a source's `transform` makes `LocationPathGeometries` records
- **THEN** it passes each one to `deps.emit`, and returns its other records in the
  `SourceManifest`

#### Scenario: Missing run export fails early

- **WHEN** `sources/<source-id>/intake.source.ts` declares no `transform`
- **THEN** intake fails before parsing any path or writing any database rows

### Requirement: Source-Local Identity In The Returned Manifest

Each record in the manifest `transform` returns MUST be keyed by its source-local
identity. The runtime MUST preserve those keys when importing and MUST NOT generate
canonical database ids; canonical cuid2 assignment and persistence MUST remain the
responsibility of the existing pipeline's `SourceNameToCanonicalId` state.

#### Scenario: Record key is the source-local identity

- **WHEN** `transform` returns a `Personnel` record keyed by `12345` for an officer whose
  POST ID is `12345`
- **THEN** the existing pipeline mints or reuses the canonical cuid2 for that source-local
  key, and the runtime assigns no canonical id itself

#### Scenario: The manifest carries no canonical ids

- **WHEN** `transform` returns its `SourceManifest`
- **THEN** the manifest contains source-local record keys only and no canonical database
  ids

#### Scenario: Re-running the same snapshot is not a second import

- **WHEN** an operator transforms the same source again against the same snapshot
- **THEN** the import compares it with the database and writes only what differs, such as a link
  from a name AI has read since, and creates no duplicate rows
