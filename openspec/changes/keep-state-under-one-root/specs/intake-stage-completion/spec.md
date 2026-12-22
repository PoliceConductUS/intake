## MODIFIED Requirements

### Requirement: Successful phase outputs are required

Generation and internal artifact import SHALL require a recorded successful transformation of exactly the acquires they take as input, each listed in the namespace's `acquire.yaml`, whose input snapshot and output integrity still match. They SHALL reject missing completion evidence and SHALL NOT silently select older output. The current generation SHALL consume only its own mutation output. Explicit standalone/manual sources SHALL retain their existing no-network-acquisition semantics.

#### Scenario: A standalone source

- **WHEN** generation or internal artifact import takes a standalone source as input
- **THEN** the recorded input of the required successful transformation is none

#### Scenario: Changed input or artifacts

- **WHEN** the input or the artifacts of the recorded successful transformation changed
- **THEN** generation or internal artifact import rejects it

#### Scenario: Helper-created or stale artifacts

- **WHEN** generation is given unrecorded artifacts or artifacts whose source inputs or output bytes changed
- **THEN** it fails before appending or applying database mutations

#### Scenario: Transform fails after a previous success

- **WHEN** a newer transform attempt fails
- **THEN** generation fails instead of selecting an older successful transform

#### Scenario: The recorded transformation is of other acquires

- **WHEN** generation takes a list of acquires as input and the recorded successful transformation read a different list
- **THEN** it fails before appending or applying database mutations
