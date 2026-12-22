## ADDED Requirements

### Requirement: Reset checks each replayed acquisition once

Inside `data reset`, for each replayed acquisition, transform SHALL hash that acquired input once, when it starts, and digest the Artifacts once, when it records them. Generate SHALL NOT hash the input or digest the Artifacts again; it SHALL still require that the recorded transform read the acquisition the acquire pointer names and wrote these Artifacts. `data transform` and `data generate` run on their own SHALL keep every check.

#### Scenario: Checks run once per replayed acquisition

- **WHEN** reset transforms and generates each retained acquisition of a source
- **THEN** each acquired input is hashed once and its Artifacts are digested once, when transform records them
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

Given the same retained acquisitions, workspace corrections and migrations, `data reset --no-acquire` SHALL write the same chain entries, with the same mutations in the same order, as a reset before this change. Only the `sourceArtifactsPath` of each entry, which names the transform's command folder, MAY differ.

#### Scenario: Chain compare after a reset

- **WHEN** a reset on this change's code runs with the retained acquisitions of the previous reset
- **THEN** every file in `data/mutations` has the same name and bytes as its copy in that reset's `previous-mutations`, except the `sourceArtifactsPath` line of each top-level entry
