## ADDED Requirements

### Requirement: Compute bookings from acquired evidence

An Irving acquisition SHALL hold only the acquired evidence: the workbook, the geographic evidence, and a placed TCOLE ID file. Acquisition SHALL verify the evidence and SHALL write no file computed from it. Each transform SHALL compute the normalized bookings from the evidence of the acquisition it reads, with the checks acquisition makes, and SHALL read no other file of the acquisition.

#### Scenario: An acquisition holds only evidence

- **WHEN** intake acquires the Irving workbook and its geographic evidence
- **THEN** the acquisition's output holds the copied evidence and no normalized bookings file or provenance file

#### Scenario: An acquisition made before normalized bookings changed form

- **WHEN** a transform reads a completed acquisition that holds its evidence and a normalized bookings file written by older code
- **THEN** the transform computes the bookings from the evidence, does not read the older file, and returns the same records as for an acquisition that holds the evidence alone

#### Scenario: Evidence that no longer verifies

- **WHEN** a transform reads an acquisition whose evidence fails a check that acquisition makes
- **THEN** the transform stops with that check's error and returns no record

## REMOVED Requirements

### Requirement: Complete public aggregates

**Reason**: The owner asked for a complete import of arrest records (2026-11-22). Aggregates become views over `arrest`, `arrest_charge`, `arrest_offense` and `arrest_agency_personnel`.

**Migration**: Use `site_arrest_coverage` and `site_arrest_breakdown` from the `arrest-records` capability. The tables `arrest_profile` and `agency_arrest_profile` are dropped.

### Requirement: Expose missing-charge source quality

**Reason**: The JSON finding in the agency aggregate is replaced by one annotation on the agency that holds the number of bookings without charge records.

**Migration**: Read the agency's annotation with code `arrest_without_charge_records`; its value is the total.
