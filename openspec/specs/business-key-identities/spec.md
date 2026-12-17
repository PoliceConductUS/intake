# business-key-identities Specification

## Purpose

Keep the canonical identity of records identified by a business key stable across database resets.

## Requirements

### Requirement: Business-key identities survive database resets

The shared identity resolver SHALL persist IDs in the existing source-name
ledger under intake-owned names made from the record's unique columns. It SHALL
consult that durable mapping and, when the mapping has no entry, mint a new ID.
It SHALL NOT query the database to find an ID. Newly minted IDs SHALL be persisted
before returning; failed persistence SHALL fail resolution.

#### Scenario: A new entity is resolved again after reset

- **WHEN** an entity was resolved with no existing database row
- **AND** a new command runs against an empty database using the same workspace
- **THEN** AuthorityLicense, License and ArrestProfile reuse their recorded IDs
- **AND** dependent foreign keys use those same IDs

#### Scenario: An existing database identity has no mapping

- **WHEN** the mapping has no entry for a record
- **AND** the database holds a row with the same unique columns
- **THEN** resolution mints a new ID without reading that row
- **AND** writing the record fails on the unique constraint

### Requirement: Business-key identities converge across sources

Records with the same unique columns SHALL converge independently of source
namespace or source-local name. Historical corrections SHALL be workspace mapping
data, never per-record code or direct database writes.

#### Scenario: Multiple source variants identify one business key

- **WHEN** different source namespaces or names resolve the same unique columns
- **THEN** concurrent facades and subsequent commands use one durable ID

#### Scenario: A historical ID has been restored in the mapping

- **WHEN** a workspace mapping records an original ID and the database still has a replacement
- **THEN** identity resolution uses the mapped original ID
