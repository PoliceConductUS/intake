# data-reset Specification

## Purpose

Rebuild retained source history in chronological acquisition order while preserving identities and bounding replay payloads.

## Requirements

### Requirement: Replay retained acquisition history

Reset SHALL rebuild from every acquire listed in each source's `acquire.yaml`, in list order, which is chronological acquisition order. After the schema reset it SHALL run `data update`, in which every listed acquire is pending, and SHALL write to the database only through that `data update`. Each command it runs SHALL be its own command with its own folder and log. It SHALL preserve source dependency order, identities, corrections and standalone-source behavior.

#### Scenario: Older-only records survive

- **WHEN** an older listed acquire contains a record absent from the last listed acquire
- **THEN** the rebuilt database holds that record
- **AND** values a later acquire supplies for a matching record replace the earlier ones

### Requirement: Replay changes acquire.yaml only by running acquires and stops on failure

Reset SHALL NOT write `acquire.yaml` to choose a command's input; only an acquire it runs adds an entry. It SHALL reject a list whose last entry's output is missing and stop on a failed command. An acquire output that the list does not hold SHALL NOT be treated as a completed input.

#### Scenario: Superseded outputs were pruned

- **WHEN** an operator removed an older listed acquire's output while retaining its command audit descriptor
- **THEN** reset processes the remaining listed outputs
- **AND** it still requires the last listed output

#### Scenario: A snapshot fails

- **WHEN** a command reset runs fails
- **THEN** reset stops before later commands
- **AND** reset has written nothing to `acquire.yaml` but the entries of acquires it ran

### Requirement: Bound replay statement payloads

Replay SHALL bound multi-row create statements by both parameter count and serialized payload bytes for every record kind. A single oversized record SHALL execute alone without truncation. Batching SHALL preserve order and the existing chain-entry transaction.

#### Scenario: Large retained payloads

- **WHEN** consecutive creates would exceed one MiB of serialized field payload
- **THEN** replay flushes the preceding batch before adding the next record
- **AND** all records retain their original values and order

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
