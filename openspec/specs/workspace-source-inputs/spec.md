# workspace-source-inputs Specification

## Purpose

Define the Irving workbook as a workspace acquisition input.

## Requirements

### Requirement: Irving reads its files from its own acquire output folder

The Irving arrests source MUST be manual-only (`manual: true`) and MUST read `arrests.xlsx` and `geography/` from its own acquire output folder, whether a person put them there or `--from-local` copied them. It MUST NOT read a folder outside its command folder or search alternative paths, and MUST NOT copy those files into `evidence/`. Its normalized JSONL MUST be written to that output folder.

#### Scenario: Workbook is in the acquire's output folder

- **WHEN** `intake data acquire gov/irvingtx/arrests --from-local <folder>` runs on a folder holding `arrests.xlsx` and `geography/`
- **THEN** the acquire reads that workbook from its output folder and writes normalized JSONL to that folder

#### Scenario: Workbook is missing from the acquire's output folder

- **WHEN** acquisition runs and its output folder holds no `arrests.xlsx`
- **THEN** acquisition fails with an error naming the missing file
