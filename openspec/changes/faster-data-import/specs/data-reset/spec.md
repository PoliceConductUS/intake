## ADDED Requirements

### Requirement: Replay leaves the pointer unchanged and stops on failure

Reset SHALL leave the acquisition pointer of every source unchanged on success or failure. It SHALL reject a missing latest acquisition and stop on a failed snapshot. Acquisition outputs newer than the latest completed pointer SHALL NOT be treated as completed inputs.

#### Scenario: Superseded outputs were pruned

- **WHEN** an operator removed an older acquisition output while retaining its command audit descriptor
- **THEN** reset processes the latest completed output
- **AND** it still requires the latest completed output

#### Scenario: A snapshot fails

- **WHEN** transformation, generation, or application fails for an acquisition
- **THEN** reset stops before later sources and leaves the acquisition pointer unchanged

### Requirement: Replay the latest acquisition

Reset SHALL process only the latest completed acquisition output of each source, as its acquire pointer names it. It SHALL transform, generate, and apply that output before advancing to the next source. It SHALL NOT read an older retained acquisition output. It SHALL preserve source dependency order, identities, corrections and standalone-source behavior.

#### Scenario: Older-only records are not imported

- **WHEN** an older retained acquisition contains a record absent from the latest acquisition
- **THEN** reset does not import that record
- **AND** reset transforms, generates and applies the latest acquisition once

#### Scenario: Checks run once per source

- **WHEN** reset transforms and generates a source
- **THEN** the acquired input is hashed once and the Artifacts are digested once, when transform records them
- **AND** `data transform` and `data generate` run on their own still check both

### Requirement: Generate writes the chain entry it built

`data generate` SHALL write a chain entry from the DatabaseMutations envelope its dry import built in memory, stamped with `data-mutation/version`, `data-mutation/previous` and the entry name, without reading that envelope back from disk. The dry import SHALL NOT write a copy of the envelope or its mutation files into its command folder. The written entry SHALL be byte-identical to the entry written before this change from the same dry import. An empty diff SHALL append no entry.

#### Scenario: Non-empty diff

- **WHEN** a dry import yields at least one mutation that is not a read
- **THEN** `data generate` appends the next chain entry with the same files and bytes as before this change
- **AND** the generate command folder holds no DatabaseMutations envelope

#### Scenario: Empty diff

- **WHEN** a dry import yields only read mutations
- **THEN** `data generate` appends no chain entry

### Requirement: A reset on new code keeps the same chain

Given the same latest acquisitions, workspace corrections and migrations, `data reset --no-acquire` SHALL write the same chain entries, with the same mutations in the same order, as a reset before this change in which each source retained only its latest acquisition. Only the `sourceArtifactsPath` of each entry, which names the transform's command folder, MAY differ.

#### Scenario: Chain compare after a reset

- **WHEN** a reset on this change's code runs with the latest acquisitions of the previous reset
- **THEN** every file in `data/mutations` has the same name and bytes as its copy in that reset's `previous-mutations`, except the `sourceArtifactsPath` line of each top-level entry

## REMOVED Requirements

### Requirement: Replay retained acquisition history

**Reason**: The owner chose on 2026-12-22 to replay only the latest acquisition of each source; replaying every retained acquisition took about 45 of a reset's 113 minutes.

**Migration**: "Replay the latest acquisition" replaces it. A record only in an older acquisition no longer reaches the database through reset.

### Requirement: Replay restores the pointer and stops on failure

**Reason**: Reset no longer rewrites the acquire pointer, so it has nothing to restore (owner, 2026-12-22).

**Migration**: "Replay leaves the pointer unchanged and stops on failure" replaces it.
