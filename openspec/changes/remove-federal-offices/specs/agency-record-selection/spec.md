## REMOVED Requirements

### Requirement: Confirmed cross-source federal agency identities

**Reason**: The federal source no longer emits agencies, so the federal source names `fbi-headquarters`, `dea-headquarters`, `atf-headquarters` and `usss-headquarters` are no longer resolved. Pointing them at TCOLE agencies made two sources write the same fields of four agency rows.

**Migration**: TCOLE agencies 509500, 509501, 509503 and 509504 keep their canonical IDs and slugs and are written by TCOLE alone. Their federal organization is set through `parent_federal_agency_id` cache corrections. The four federal ledger mappings stay in the workspace unread.
