# canonical-id-preservation Specification

## Purpose

Preserve established canonical IDs when the identity ledger is reconstructed: seed it from external source-key maps, reuse seeded IDs, mint only for new entities, and keep identities whose TCOLE names were boolean-encoded.

## Requirements

### Requirement: Ledger seeded from external source-key to canonical-ID maps

A one-time ledger-seed step SHALL transcribe the prior TCOLE identity maps
(`agencies.yaml` keyed by `DEPARTMENT_NUMBER`, `personnel.yaml` keyed by
`PUBLIC_GUID`, `agency-officers.yaml` keyed by the service tuple) into the intake
`SourceNameToCanonicalId` ledger for namespace `gov/texas/tcole`. The ledger entry
name MUST equal the source key and its `canonicalId` MUST equal the mapped existing ID.

#### Scenario: a mapped department number seeds its existing agency ID

- **WHEN** `agencies.yaml` maps `DEPARTMENT_NUMBER` `101100` to agency ID
  `cm76wpxb601c7vrvgow6oyt53`
- **THEN** the ledger contains an Agency `SourceNameToCanonicalId` record whose
  `metadata.name` is `101100` and whose `spec.canonicalId` is
  `cm76wpxb601c7vrvgow6oyt53` under namespace `gov/texas/tcole`

### Requirement: The ledger seed uses the existing ledger writer

The ledger-seed step SHALL use the existing `persistSourceNameToCanonicalIds`
writer so that record naming and encoding match what the loader reads.

#### Scenario: seeded map round-trips through the loader

- **WHEN** the seed step runs and `loadSourceNameToCanonicalIds("gov/texas/tcole")`
  is then called
- **THEN** the returned agencies/personnel/agencyPersonnel maps contain every
  seeded key mapped to its original canonical ID

### Requirement: Reconstruction reuses seeded IDs and mints only for new entities

When `intake run` imports the TCOLE artifacts, the pipeline SHALL reuse a
pre-seeded canonical ID for any entity whose source key is already in the ledger
and SHALL mint a fresh `cuid2` only for entities with no seeded mapping. Existing
canonical IDs MUST NOT change.

#### Scenario: a previously-seeded officer keeps its ID

- **WHEN** a Personnel record keyed `1000033` is imported and `1000033` is already
  seeded to `cm7a0bgot04alewvgibyq384j`
- **THEN** the officer row is written with ID `cm7a0bgot04alewvgibyq384j` (no new ID minted)

#### Scenario: a brand-new officer gets a fresh ID

- **WHEN** a Personnel record keyed by a `PUBLIC_GUID` absent from all seed maps
  is imported
- **THEN** a new `cuid2` is minted and persisted for it, leaving all seeded IDs unchanged

### Requirement: Boolean-encoded TCOLE names preserve established identities

Excel boolean name cells SHALL be decoded as boolean text rather than their raw
numeric XML storage value. Confirmed source identifiers SHALL resolve to their
original personnel and employment IDs and original published personnel slugs.

#### Scenario: True was stored as a boolean

- **WHEN** the workbook encodes a first or last name as boolean true
- **THEN** the decoded name is `true` (case-insensitive), never `1`
- **AND** source identifiers remain unchanged

#### Scenario: Reconstruct the five confirmed omitted identities

- **WHEN** the corrected local mutation lineage is replayed
- **THEN** the five personnel records have their original IDs and slugs
- **AND** the five matched employment records have their original IDs
- **AND** all license IDs and relationship contents are preserved
- **AND** none of the ten mistakenly allocated IDs is recreated
