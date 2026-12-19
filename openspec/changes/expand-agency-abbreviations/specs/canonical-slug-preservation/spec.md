## MODIFIED Requirements

### Requirement: Canonical URL identity survives intake

Intake MUST preserve established canonical IDs and slugs for every slug-bearing entity when loading records. Source slugs MUST NOT override or assign canonical slugs. New slugs MUST be assigned uniquely by intake.

#### Scenario: Corrected source name and slug

- **WHEN** an existing entity is imported with a corrected name or a different source slug
- **THEN** its canonical ID and established slug remain unchanged

#### Scenario: Agency name changes by expanding abbreviations

- **WHEN** an existing agency's stored name changes only because intake spells out its abbreviations
- **THEN** its canonical ID and established slug remain unchanged

#### Scenario: Cache survives database reset

- **WHEN** a canonical entity has a cached slug and no database row
- **THEN** intake reuses the cached slug and canonical ID

#### Scenario: Database and cache disagree

- **WHEN** the database and canonical cache hold different slugs for the same entity
- **THEN** intake fails loudly instead of silently changing either value

#### Scenario: A new record arrives before an existing cached record after reset

- **WHEN** a new entity would generate a slug already cached for another canonical identity, including one absent from the current import
- **THEN** intake assigns the new entity a different unique slug and preserves the existing cached assignment
