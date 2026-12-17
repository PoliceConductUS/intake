## REMOVED Requirements

### Requirement: Retain person-level discipline during shared import selection

**Reason**: Import no longer selects; every valid discipline, person, license and education record is imported.

**Migration**: Use `agency-record-selection`, "Intake imports every valid record".

### Requirement: Retain explicitly declared personnel independently of returned actions

**Reason**: `personnelSourceNames` existed only to keep people through import selection, which is deleted.

**Migration**: MN POST stops emitting `personnelSourceNames`; the Artifacts field is deleted. Every valid person is imported.

### Requirement: Declared personnel do not widen agency admission

**Reason**: Split from "Retain explicitly declared personnel independently of returned actions"; removed with it, for the same reason.

**Migration**: As for "Retain explicitly declared personnel independently of returned actions".
