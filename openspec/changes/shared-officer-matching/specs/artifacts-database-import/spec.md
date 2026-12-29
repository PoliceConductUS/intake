## ADDED Requirements

### Requirement: Database Writes

The artifacts import pipeline MUST write transformed rows directly to the database configured by `DATABASE_URL` and MUST fail loudly rather than report partial success. The intake CLI MUST load `.env` from the current working directory before running the artifacts import command, while preserving any already exported process environment values.

#### Scenario: DATABASE_URL is loaded from .env

- **WHEN** an operator runs `intake import artifacts /path/to/artifacts.yaml` from a working directory containing `.env`
- **AND** `.env` defines `DATABASE_URL`
- **AND** `DATABASE_URL` is not already exported in the process environment
- **THEN** intake uses the `.env` value as the target database URL

#### Scenario: DATABASE_URL is missing

- **WHEN** `DATABASE_URL` is not set
- **THEN** intake fails before writing database rows

#### Scenario: Exported DATABASE_URL takes precedence

- **WHEN** an operator runs `intake import artifacts /path/to/artifacts.yaml` from a working directory containing `.env`
- **AND** both `.env` and the process environment define `DATABASE_URL`
- **THEN** intake uses the process environment value as the target database URL

#### Scenario: INTAKE_WORKSPACE is loaded from .env

- **WHEN** an operator runs `intake import artifacts /path/to/artifacts.yaml` from a working directory containing `.env`
- **AND** `.env` defines `INTAKE_WORKSPACE`
- **AND** `INTAKE_WORKSPACE` is not already exported in the process environment
- **THEN** intake uses the `.env` value as the workspace root

#### Scenario: Database connection cannot be established

- **WHEN** intake cannot connect to the database configured by `DATABASE_URL`
- **THEN** intake fails before writing database rows

#### Scenario: Supported rows are written to target tables

- **WHEN** Artifacts envelope validation, mapping validation, transformation, and database connectivity all succeed
- **THEN** intake writes agency rows to `public.agency`, personnel rows to `public.personnel`, and agency-personnel rows to `public.agency_personnel`

#### Scenario: Database record CRU failure stops the import

- **WHEN** any database create/read/update operation fails
- **THEN** intake stops creating, reading, or updating subsequent records
- **AND** rolls back the database transaction
- **AND** reports the underlying database error

#### Scenario: Required insert fields come from cached database schema metadata

- **WHEN** intake connects to the database for a artifacts import
- **THEN** intake reads supported table column metadata once before preparing rows
- **AND** uses the cached metadata to determine which insert fields are required for the import-artifacts replay
- **AND** always treats durable row IDs as required intake-owned values even if the database column has a default

#### Scenario: New row slugs are checked before writing a ready Import

- **WHEN** intake has prepared rows for an import-artifacts replay
- **THEN** intake collects the unique slugs for new rows in each slug-bearing target table
- **AND** queries each slug-bearing target table once for existing rows with those slugs
- **AND** fails before writing a ready Import if an established or cached slug of a new row already belongs to a different existing row, or two new rows for the same target table have the same established or cached slug
- **AND** gives a generated slug that is already taken a `-2` suffix (the next free number) instead of failing

#### Scenario: New agency insert requires schema-required resolved agency fields

- **WHEN** intake must insert a new agency row
- **AND** cached database schema metadata says an agency field is required
- **THEN** the source entity or shared update operation must provide that field before insert
- **AND** intake attempts dynamic resolution for supported dynamic canonical fields before failing
- **AND** intake fails loudly before inserting that agency row if required fields remain absent

#### Scenario: Existing rows update owned fields only

- **WHEN** a transformed row has the same canonical ID as an existing database row
- **THEN** intake updates only the fields owned by the Artifacts envelope source or by intake mapping resolution
- **AND** intake preserves fields not owned by the Artifacts envelope source or intake mapping resolution

#### Scenario: Same source Artifacts imported again

- **WHEN** source Artifacts with the same namespace and `metadata.name` were imported before
- **THEN** intake compares their records with the database again and writes only what differs

#### Scenario: Database record CRU fails

- **WHEN** any database create/read/update operation fails
- **THEN** intake reports failure and MUST NOT report the import as successful

#### Scenario: Database-generated canonical IDs are not used

- **WHEN** intake inserts or updates an agency, personnel, or agency-personnel row
- **THEN** the canonical row ID is supplied by intake from source-key mapping resolution
- **AND** intake MUST NOT rely on the database to assign canonical IDs

## REMOVED Requirements

### Requirement: Database Write Contract

**Reason**: It requires intake to refuse a second import of the same source Artifacts. New saved AI answers can change the links of the same input.

**Migration**: "Database Writes" keeps every other scenario. This delta also records three rules the owner approved (owner, 2026-12-22): a new row's slug fails the import only when it is an established or cached slug of a different row; a generated slug that is already taken gets a numeric suffix such as `-2`; and the `officers` table is now `personnel`.
