## ADDED Requirements

### Requirement: Expand county in imported sheriff agency names

Intake SHALL expand the abbreviation `Co.` immediately before `Sheriff` or `Sheriffs` in agency names to `County`. Intake SHALL expand a final `Dept.` to `Department`. An existing agency SHALL retain its canonical ID and established slug on reimport.

#### Scenario: A sheriff's office has an abbreviated county name in the source

- **WHEN** an existing agency is reimported with the name `Example Co. Sheriff's Office`
- **THEN** the agency name becomes `Example County Sheriff's Office` on the same record and the existing slug is preserved

#### Scenario: A reviewed article uses an abbreviated agency name

- **WHEN** a reviewed source uses one of the agency abbreviations expanded on import
- **THEN** the source resolves the same unique agency and personnel assignment using the expanded name
