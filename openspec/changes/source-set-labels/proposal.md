## Why

Readers need to see when a license action is adverse and when an officer started a job long before being licensed. The website may not decide either (owner, 2026-11-22), so it lost the "Adverse action" flag in commit `84c5cec`. The planned replacement, central license action type tables (`supply-site-display-data` tasks 3.1-3.3), was rejected by the owner on 2026-12-13 as over-engineered and not source-specific. Each source knows its own data, so each source sets the labels on the records it writes.

## What Changes

- New column `license_action.labels` and new column `agency_personnel.labels`: a JSON array, default `[]`, of `{text, tone}` objects. `text` is the label shown to readers; `tone` is `warning`, the only tone for now. A check constraint enforces the shape.
- A source sets labels by emitting `labels` on the record and removes them by emitting `labels: []`. Every source that writes `LicenseAction` or `AgencyPersonnel` emits `labels` on every record, so a label disappears as soon as the source stops setting it.
- TCOLE (`gov/texas/tcole`):
  - `LicenseAction` with action text `Administrative Hold` gets `{text: "Adverse Action", tone: "warning"}`. Other action texts get `[]` until the owner names more.
  - `AgencyPersonnel` whose license is `Peace Officer`, `Jailer` or `Telecommunications Operator`, and whose `start_date` is more than 30 days before that license's first `DATE_AWARDED`, gets `{text: "Started <n> days before license granted", tone: "warning"}`.
- Oregon DPSST (`net/bpl-orsnapshot/www/public-inquiry-cj`): `AgencyPersonnel` whose `start_date` is more than 30 days before the person's first award of the Basic certification of the same job type as the assignment's linked certification gets the same label.
- Minnesota POST emits `labels: []` on its `AgencyPersonnel` records.
- New column `licensing_authority.rules`: a JSON array, default `[]`, of `{text, citation, url}` objects, set by the source that writes the authority record. TCOLE and Oregon state their hiring-before-license rules with a link to each statute. The licensing authority page shows the rules and the number of that authority's assignments that carry a label (new column `site_licensing_authority_page.labeled_assignment_count`).
- The `supply-site-display-data` license action type tasks (3.1-3.3) and the website's task 4.3b are replaced by this change.

## Capabilities

### New Capabilities

- `source-set-labels`: labels a source sets on its license actions and assignments, their stored shape, the TCOLE and Oregon rules, and the rules and labeled-assignment count on the licensing authority page.

### Modified Capabilities

- `supply-site-display-data` (in-flight): its `license-action-types` capability is withdrawn.

## Impact

- **Intake code:** a migration adding both columns; regenerated `src/shared/io/entity-specs.ts` and `docs/data-request-format.md`; `sources/gov/texas/tcole/transform.ts`, `sources/net/bpl-orsnapshot/www/public-inquiry-cj/transform.ts` and `sources/com/site/my/mnitservices/post-license-search/transform.ts` with their tests and READMEs.
- **Data:** after merge, generate and apply TCOLE, Oregon and Minnesota. About 1,440 license actions and about 18,500 assignments get a label (counts from the 2026-12-12 local database).
- **Website (separate change in `policeconduct.org`):** show the authority's `rules` (text with a link to each citation) and `labeled_assignment_count` on the licensing authority page; add the new columns to `scripts/validate-schema-contract.mjs`; the license timeline on personnel pages and the assignment rows on personnel and agency roster pages show each stored label, with `warning` in the shared warning color. The website shows only stored text.
- **Not covered:** licensing authority annotations, `data_annotation`, and the `/data-annotations/` index are unchanged.
