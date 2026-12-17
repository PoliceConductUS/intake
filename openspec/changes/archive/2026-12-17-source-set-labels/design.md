# Design

## Stored shape

Migration `20261213000000_source_set_labels.sql`:

- Table `public.licensing_authority_explanation`: `id text primary key`, `licensing_authority_id text not null references public.licensing_authority (id)`, `heading text not null`, `body text not null` (markdown), `citations jsonb not null` (non-empty array of `{citation, url}`, each a non-blank string, `url` starting with `https://`), `sort_order integer not null`, `data_source_values jsonb not null`; unique `(licensing_authority_id, sort_order)`.
- `public.labels_valid(value jsonb) returns boolean`, immutable: a JSON array of objects with keys `text` (non-blank string) and `tone` (`warning`), and optionally `explanation_id` (non-blank string), and no other keys.
- `labels jsonb not null check (public.labels_valid(labels))` on `license_action` and `agency_personnel`. The migration uses `[]` only to populate existing rows, then drops the default; every new row supplies its labels.

`LicensingAuthorityExplanation` is a new record kind added like `StateFilingPeriod` (`7903ef3`): an entry in `scripts/lib/entity-spec-generator.ts`, generated I/O modules, and `meta.catalog` role `operational` (like `state_filing_period`: outside the graph walk, read directly). Its canonical ID is minted from its source name and `licensing_authority_id` resolves by reference, with no resolver registry entry. TCOLE and Oregon write explanations, so `data reset` needs no change.

## Labels and explanation links

A source writes `explanation_id` as the explanation's source name. The `labels` override resolver in `resolver-registry.ts` resolves each source name through the source's namespace to the canonical `LicensingAuthorityExplanation` ID, resolve-or-fail, as other references resolve. The label's `text` and `tone` pass through unchanged. Label order is the order the source emits.

A source emits `labels` on every `LicenseAction` and `AgencyPersonnel` record it writes. Removing a label is emitting the record without it.

## Wait labels

The source computes the wait while transforming and writes only the label; nothing stores the number of days.

- **TCOLE:** for a Services row whose canonical license type is `Peace Officer`, `Jailer` or `Telecommunications Operator`, the wait is the person's first `DATE_AWARDED` for that license minus `ST_DATE`. The first-award dates come from one map shared with `License.first_awarded`.
- **Oregon:** the job type is the linked certification name without its last word when that word is `Basic`, `Intermediate`, `Advanced`, `Supervisory`, `Management` or `Executive`; the wait is the person's first award of `<job type> Basic` minus the episode's `start_date`. No label when the person holds no Basic certification of that type.
- Above 30 days, the source adds `{text: "Started <n> days before license granted", tone: "warning", explanation_id}`, `<n>` in `en-US` digit grouping, pointing to the source's explanation of working before licensing.

## TCOLE action labels

`buildLicenseActions` sets `[{text: "Adverse Action", tone: "warning"}]` when the trimmed action text is in `ADVERSE_ACTION_TEXTS` (`Administrative Hold`), else `[]`. The transform logs the count of labeled actions and assignments.

## Explanations

The source that writes the licensing authority record emits `LicensingAuthorityExplanations` alongside `LicensingAuthorities`. Each explanation covers something counterintuitive, not every rule. The first are:

- TCOLE: jailers and telecommunicators may work before they are licensed, within the period the Texas Occupations Code allows (§ 1701.310, § 1701.405); peace officers must be licensed before appointment (§ 1701.301), which is why a long gap on a peace officer assignment stands out.
- Oregon DPSST: officers may be employed before certification, within the period ORS 181A.490 allows.

Before writing the text, the implementer reads each statute and states the limits exactly as the statute does; the sketches above are not the final text. Bodies use plain words at an 8th-grade reading level and make no claim about legality, danger or any person.

## Wording

"Adverse Action" is the owner's text. "Started <n> days before license granted" states two stored dates and nothing else.

## Website

In PR #58:

- `scripts/validate-schema-contract.mjs` requires the new columns and table.
- On the personnel page, `LicenseTimeline.astro` and the assignment rows render each label's `text` as a badge with class `label--<tone>`; a label with an `explanation_id` links to `#explanation-<id>` on its authority's page.
- The licensing authority page renders each explanation with id `explanation-<id>`, its heading, the markdown body and the citations as links.

## Withdrawn

`supply-site-display-data` tasks 3.1-3.3 and the `license-action-types` capability, and website task `surface-license-discipline-data` 4.3b, are marked withdrawn with a pointer to this change.

## Risks

- About 27,100 assignments get a wait label (about 10,300 TCOLE, about 16,800 Oregon); most TCOLE peace officer ones started before 2010. The label states the dates as recorded.
- A source text change (for example TCOLE renaming "Administrative Hold") drops the label silently; the logged count shows it.

## One design for license actions (owner, approved 2026-12-13)

Every action a licensing authority takes on a person's license is one `license_action` row, in all states: every licensing source, now and later, writes its authority's actions this way (owner: "in ALL STATES"). Texas and Oregon already write their actions this way; Minnesota writes its POST disciplinary actions to `discipline` today. This section brings Minnesota in.

### Stored shape

Migration `20261214000000_license_action_details.sql`:

- `license_action` gains the license action details, all nullable and not blank when set (check `license_action_details_not_blank`): `case_number`, `document_url`, `end_date date`, `allegation`, `violation`, `finding`, `chief_action`, `sanction`. A source fills them only when its records have them; Texas and Oregon leave them null.
- `discipline` and `discipline_agency_personnel` are dropped (the link table holds no rows), with their `meta.catalog` rows and approved graph edges; the record kinds `Discipline` and `DisciplineAgencyPersonnel` are removed from the generator.
- The counts views replace `discipline_count` with `adverse_action_count`: the person's or authority's license actions whose `labels` hold a label with text `Adverse Action`. The agency page's own `discipline_count` counted only disciplinary actions linked through `discipline_agency_personnel`, which holds no rows, so it is dropped with that table; the agency roster keeps each person's count (`person_adverse_action_count`, from the personnel page view).

### Minnesota

- Each POST disciplinary action (source field `disciplinaryActions`) becomes a `LicenseAction` keyed by its complaint ID, on the officer's Minnesota license: `action` is the action name as published (`SACO`, `Revocation Order`, `Board Order`, `Court Order`, `Other Document`), `action_date` the effective date, `end_date` the expiration date, the license action details from the document review, and `labels: [{text: "Adverse Action", tone: "warning"}]`.
- An officer with two Minnesota licenses (7 people): see Decisions 1 and 3.
- A document URL shared by several license actions is one coverage link. Its title and date come from the license action whose case number is printed as a whole token, not as the start of a longer number, in the stored PDF (`documents/<stem>.pdf`); `documentName` in `document.json` is not used for this, because acquire copies it from the first record that cites the URL. Every other license action that points at that URL gets no `document_url` and a `document-belongs-to-another-license-action` finding on the licensing authority. One URL in the current data is cited by two different license actions: the PDF prints "PB 21-011", names Gerald Lee Agin and is dated 11 March 2021, so the link keeps "Revocation Order PB 21-011", 2021-03-11, and Dean Albers' 2005 SACO, which Minnesota POST links to that PDF, gets the finding. The other 6 shared URLs are one license action cited twice and need nothing.

### Labels

`ADVERSE_ACTION_TEXTS` per source, matched on the trimmed action text:

- TCOLE: `Administrative Hold`, `1st Reprimand`, `2nd Reprimand`, `3rd Reprimand`, `Reprimanded`, `***SUSPENDED***`, `Probated Suspension`, `Service Time Suspension`, `Felony Arrest Suspension`, `Revoked`, `Permanent Voluntary Surrender`, `Temporary Voluntary Surrender`, `Inactive – Out of Compliance`, and every text starting `Noncompliant `.
- Oregon: `REVOKED`, `Suspended`, `SuspendMnt`, `SuspenMUR`, `Denied`, `Relinquish`.
- Minnesota: every POST disciplinary action.

### Website (PR #58)

- The personnel page shows one "License history" timeline for every state. An action with license action details opens to show them under "Details" (case number, document, allegation, rule broken, finding, chief's action, penalty, end date). `PersonnelDiscipline.astro` and the Discipline section are removed.
- The licensing authority page's license actions table covers all three states; the "License action details" list shows the actions with a case number, document or decision detail, read from `site_licensing_authority_license_action`, with the same filter and paging.
- Metric labels that said "Discipline" say "Adverse actions" and read `adverse_action_count`.

### Decisions

1. A Minnesota officer with two Minnesota licenses (7 people) gets the license action on each license, since the POST Board acts on the person (owner, approved 2026-12-13).
2. `adverse_action_count` counts actions carrying the label text "Adverse Action" (owner, approved 2026-12-13).
3. A Minnesota license action written on several licenses of one person counts and lists once (owner, approved 2026-12-14). The counts `adverse_action_count` (in `site_personnel_page` and `site_licensing_authority_page`), `license_action_count` (in `site_licensing_authority_page`) and `record_count` (in `site_licensing_authority_count`) count a license action with a case number once per person: its copies on the person's licenses match in every published field (action, dates, case number, document and decision details). The plain view `public.site_licensing_authority_license_action` has one row per license action with a case number, document or decision detail, taken once per person: its copies on the person's licenses match in every published field (action, dates, case number, document and decision details), with `license_types text[]` listing the licenses it is on; the licensing authority page lists it once from that view. Each license's history still shows it.
4. The check `license_action_details_not_blank` rejects only blank text; text with leading or trailing spaces is stored as the source gives it (owner, approved 2026-12-14).
5. When license actions with different case numbers cite one document that could not be downloaded, the transform does not throw. Every citing action gets no `document_url` and keeps its `license-action-document-unavailable` finding. The finding's message gives the download failure reason, for example: "The document for the license action in case PB20-1-09 could not be downloaded from the state's site (the site returned 404), so its details are not shown." (owner, approved 2026-12-14).

## Corrections to values intake fills in

Sources generally do not publish `latitude`, `longitude`, `parent_federal_agency_id` or `location_path_id`: intake geocodes the coordinates and resolves the parent federal agency and the place. A correction to one of them fixes intake's work, not the source, so it applies without a public `correction` annotation (owner, 2026-12-14). Its `PropertyCorrection` record keeps the history. This also removes the repeated note a coordinate fix showed, one for `latitude` and one for `longitude` with the same message.
