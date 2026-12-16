## Why

Readers need to see when a license action is adverse and when an officer started a job long before being licensed, and they need to find out why the second is allowed. The website may not decide either (owner, 2026-11-22), so it lost the "Adverse action" flag in commit `84c5cec`. The planned replacement, central license action type tables (`supply-site-display-data` tasks 3.1-3.3), was rejected by the owner on 2026-12-13 as over-engineered and not source-specific. Each source knows its own data, so each source sets the labels on the records it writes and writes the explanations for the authority it describes.

## What Changes

- New column `labels` on `license_action` and on `agency_personnel`: a required JSON array of `{text, tone}` objects with an optional `explanation_id`. The migration fills existing rows with `[]`; new rows supply labels explicitly. `text` is shown to readers; `tone` is `warning`, the only tone for now; `explanation_id` names the licensing authority explanation the label links to.
- New table `licensing_authority_explanation`, record kind `LicensingAuthorityExplanation`: an explanation of something counterintuitive about one licensing authority, with a heading, a markdown body, citations (`{citation, url}`) and a sort order. The source that writes the licensing authority record writes its explanations.
- A source sets labels by emitting `labels` on the record and removes them by emitting `labels: []`. Every source that writes `LicenseAction` or `AgencyPersonnel` emits `labels` on every record.
- TCOLE (`gov/texas/tcole`):
  - `Administrative Hold` license actions get `{text: "Adverse Action", tone: "warning"}`.
  - A `Peace Officer`, `Jailer` or `Telecommunications Operator` assignment that started more than 30 days before the person's first award of that license gets `{text: "Started <n> days before license granted", tone: "warning", explanation_id}`.
  - TCOLE writes its explanation of working before licensing, citing the Texas Occupations Code.
- Oregon DPSST (`net/bpl-orsnapshot/www/public-inquiry-cj`): the same label, measured against the person's Basic certification of the assignment's job type, and its own explanation citing ORS 181A.490.
- Minnesota POST writes each POST disciplinary action (SACO, Revocation Order, Board Order, Court Order) as a `LicenseAction` on the officer's license, labeled "Adverse Action", with the license action details on the action. The separate `discipline` table goes away, so all three states record license actions one way (owner, 2026-12-13: "the design for mn and tx should be the same for license actions").
- "Adverse Action" labels (owner, 2026-12-13): TCOLE reprimands, suspensions, revocation, voluntary surrenders, Administrative Hold and the missed-training actions (`Inactive – Out of Compliance`, `Noncompliant …`); Oregon `REVOKED`, suspensions, `Denied` and `Relinquish`; every Minnesota POST disciplinary action.
- A Minnesota document link takes its title and date from the license action the document is for, not from each record that points at it.
- A Minnesota license action written on several licenses of one person counts once in adverse action counts and is listed once on the licensing authority page, from the new view `site_licensing_authority_license_action` (owner, 2026-12-14). A document that could not be downloaded no longer stops the transform when license actions with different case numbers cite it.
- `supply-site-display-data` tasks 3.1-3.3 and website task 4.3b are replaced by this change.
- Corrections to `latitude`, `longitude`, `parent_federal_agency_id` and `location_path_id` apply without public correction notes (owner, 2026-12-14). Existing notes resolve on generation; `PropertyCorrection` keeps the correction history.

## Capabilities

### New Capabilities

- `source-set-labels`: labels a source sets on its license actions and assignments, and licensing authority explanations.

### Modified Capabilities

- `supply-site-display-data` (in-flight): its `license-action-types` capability is withdrawn.
- `mn-post-discipline-orders`: POST disciplinary actions use license actions, with document details and shared-document handling.
- `artifacts-database-import`: corrections to values intake fills in apply without public correction annotations.

## Impact

- **Intake code:** the source-label and license-action migrations; the generated `LicensingAuthorityExplanation` I/O modules, `src/shared/io/entity-specs.ts` and `docs/data-request-format.md`; a `labels` resolver that resolves each `explanation_id` source name; the TCOLE, Oregon and Minnesota transforms with their tests and READMEs; correction application and annotation resolution.
- **Data:** transform, generate and apply TCOLE, Oregon and Minnesota on the local database; rebuild the `pr-58` preview. Lands with PR #99.
- **Website (lands with PR #58):** schema contract entries; label badges on the personnel page's license timeline and assignment rows, linked to the explanation when the label has one; the explanations on the licensing authority page.
- **Single license-action design:** a second migration adds the license action details to `license_action` and drops `discipline` and `discipline_agency_personnel`; the Minnesota transform, its tests and README; the counts views use `adverse_action_count`; on the website, the personnel page's Discipline section and the licensing authority page's list of POST disciplinary actions merge into the license action views; the authority page lists "License action details" from `site_licensing_authority_license_action`.
- **Scope of correction notes:** section 11 changes which corrections remain active in `data_annotation` and appear in existing record pages and the `/data-annotations/` index. It adds no agency-page or data-note redesign.
