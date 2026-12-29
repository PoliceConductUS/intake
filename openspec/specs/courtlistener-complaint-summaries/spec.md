# courtlistener-complaint-summaries Specification

## Purpose

Stop the CourtListener import when a complaint has no date.

## Requirements

### Requirement: A complaint with no date stops the import

When the chosen complaint's docket entry has no date that is a calendar date, the complaint summary SHALL throw, naming the case's docket address, and the import SHALL stop (owner, 2026-12-22: that should never happen). There SHALL be no `complaint-no-date` finding or `retrieval_failed` state for it.

#### Scenario: Chosen complaint with no date

- **WHEN** the chosen complaint's docket entry has `date_filed` null or `2023-02-30`
- **THEN** the import throws `complaint summary of <docket URL>: the chosen complaint's docket entry has no date that is a calendar date, so the import stops (owner, 2026-12-22).`
