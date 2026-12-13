## Why

Readers need to see when a license action is adverse and when an officer started a job long before being licensed, and they need to find out why the second is allowed. The website may not decide either (owner, 2026-11-22), so it lost the "Adverse action" flag in commit `84c5cec`. The planned replacement, central license action type tables (`supply-site-display-data` tasks 3.1-3.3), was rejected by the owner on 2026-12-13 as over-engineered and not source-specific. Each source knows its own data, so each source sets the labels on the records it writes and writes the explanations for the authority it describes.

## What Changes

- New column `labels` on `license_action` and on `agency_personnel`: a JSON array, default `[]`, of `{text, tone}` objects with an optional `explanation_id`. `text` is shown to readers; `tone` is `warning`, the only tone for now; `explanation_id` names the licensing authority explanation the label links to.
- New column `agency_personnel.days_to_license`: the whole days from the assignment's start to the grant of the entry license for that job, set by the source; negative when the license came first; null when the source cannot tell.
- New table `licensing_authority_explanation`, record kind `LicensingAuthorityExplanation`: an explanation of something counterintuitive about one licensing authority, with a heading, a markdown body, citations (`{citation, url}`) and a sort order. The source that writes the licensing authority record writes its explanations.
- A source sets labels by emitting `labels` on the record and removes them by emitting `labels: []`. Every source that writes `LicenseAction` or `AgencyPersonnel` emits `labels` on every record.
- TCOLE (`gov/texas/tcole`):
  - `Administrative Hold` license actions get `{text: "Adverse Action", tone: "warning"}`.
  - Assignments set `days_to_license` against the first award of the same license when the license is `Peace Officer`, `Jailer` or `Telecommunications Operator`; above 30 days they get `{text: "Started <n> days before license granted", tone: "warning", explanation_id}`.
  - TCOLE writes its explanations of working before licensing, citing the Texas Occupations Code.
- Oregon DPSST (`net/bpl-orsnapshot/www/public-inquiry-cj`): the same `days_to_license` and label, measured against the Basic certification of the assignment's job type, and its own explanation citing ORS 181A.490.
- Minnesota POST emits `labels: []` and a null `days_to_license`.
- New materialized view `site_agency_license_wait`: per agency and entry license, the assignments counted, how many began with the license already granted, and the minimum, quartiles and maximum of `days_to_license` among those that began before it. The agency statistics draw a box plot from it.
- `site_licensing_authority_page` gains the authority's explanations.
- `supply-site-display-data` tasks 3.1-3.3 and website task 4.3b are replaced by this change.

## Capabilities

### New Capabilities

- `source-set-labels`: labels a source sets on its license actions and assignments, the days from hire to license, licensing authority explanations, and the agency hire-to-license box plot data.

### Modified Capabilities

- `supply-site-display-data` (in-flight): its `license-action-types` capability is withdrawn.

## Impact

- **Intake code:** one migration; the generated `LicensingAuthorityExplanation` I/O modules, `src/shared/io/entity-specs.ts` and `docs/data-request-format.md`; a `labels` resolver that resolves each `explanation_id` source name; the TCOLE, Oregon and Minnesota transforms with their tests and READMEs.
- **Data:** after implementation, transform, generate and apply TCOLE, Oregon and Minnesota on the local database; rebuild the `pr-58` preview. Lands with PR #99.
- **Website (lands with PR #58):** schema contract entries; label badges on the license timeline and on assignment rows of personnel and agency roster pages, linked to the explanation when it has one; the explanations on the licensing authority page; the box plot in agency statistics.
- **Not covered:** `data_annotation` and the `/data-annotations/` index are unchanged.
