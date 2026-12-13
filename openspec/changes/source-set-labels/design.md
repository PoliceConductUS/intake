# Design

## Stored shape

Migration `20261213000000_source_set_labels.sql`:

- Table `public.licensing_authority_explanation`: `id text primary key`, `licensing_authority_id text not null references public.licensing_authority (id)`, `heading text not null`, `body text not null` (markdown), `citations jsonb not null` (non-empty array of `{citation, url}`, each a non-blank string, `url` starting with `https://`), `sort_order integer not null`, `data_source_values jsonb not null`; unique `(licensing_authority_id, sort_order)`.
- `public.labels_valid(value jsonb) returns boolean`, immutable: a JSON array of objects with keys `text` (non-blank string) and `tone` (`warning`), and optionally `explanation_id` (non-blank string), and no other keys.
- `labels jsonb not null default '[]' check (public.labels_valid(labels))` on `license_action` and `agency_personnel`.
- `agency_personnel.days_to_license integer` (nullable).
- `site_licensing_authority_page` recreated with `explanations jsonb`: the authority's explanations as `{id, heading, body, citations}` in `sort_order`.
- Materialized view `site_agency_license_wait`, one row per agency page and entry license name (`authority_license.name` of the assignment's license, or the Basic name for Oregon, as the source recorded through `days_to_license`): `assignment_count`, `licensed_at_start_count` (`days_to_license <= 0`), and `min_days`, `q1_days`, `median_days`, `q3_days`, `max_days` (`percentile_cont`, rounded) over `days_to_license > 0`. Only assignments with a non-null `days_to_license` count. A view check fails the refresh when any label `explanation_id` names no `licensing_authority_explanation` row.

`LicensingAuthorityExplanation` is a new record kind added like `StateFilingPeriod` (`7903ef3`): an entry in `scripts/lib/entity-spec-generator.ts`, generated I/O modules, a resolver registry entry (canonical ID minted from the source name, `licensing_authority_id` resolved by reference), and its place in `data reset` after `LicensingAuthorities`.

## Labels and explanation links

A source writes `explanation_id` as the explanation's source name. The `labels` override resolver in `resolver-registry.ts` resolves each source name through the source's namespace to the canonical `LicensingAuthorityExplanation` ID, resolve-or-fail, as other references resolve. The label's `text` and `tone` pass through unchanged. Label order is the order the source emits.

A source emits `labels` on every `LicenseAction` and `AgencyPersonnel` record it writes. Removing a label is emitting the record without it.

## Days to license

- **TCOLE:** for a Services row whose canonical license type is `Peace Officer`, `Jailer` or `Telecommunications Operator`, `days_to_license` is the person's first `DATE_AWARDED` for that license minus `ST_DATE`, in whole days. Other license types: null. The first-award dates come from one map shared with `License.first_awarded`.
- **Oregon:** the job type is the linked certification name without its last word when that word is `Basic`, `Intermediate`, `Advanced`, `Supervisory`, `Management` or `Executive`; `days_to_license` is the first award of `<job type> Basic` minus the episode's `start_date`. Null when the person holds no Basic certification of that type.
- Above 30 days, the source adds `{text: "Started <n> days before license granted", tone: "warning", explanation_id}`, `<n>` in `en-US` digit grouping, pointing to the source's own explanation of working before licensing.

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

- `scripts/validate-schema-contract.mjs` requires the new columns, table and views.
- `LicenseTimeline.astro` and the assignment rows on personnel and agency roster pages render each label's `text` as a badge with class `label--<tone>`; a label with an `explanation_id` links to `#explanation-<id>` on its authority's page.
- The licensing authority page renders each explanation with id `explanation-<id>`, its heading, the markdown body and the citations as links.
- Agency statistics draw a box plot per entry license from `site_agency_license_wait`, with the counts beside it, as inline SVG with external CSS. No values are computed in the site.

## Withdrawn

`supply-site-display-data` tasks 3.1-3.3 and the `license-action-types` capability, and website task `surface-license-discipline-data` 4.3b, are marked withdrawn with a pointer to this change.

## Risks

- About 7,600 TCOLE peace officer labels fall on assignments that started before 2010. The label states the dates as recorded.
- A source text change (for example TCOLE renaming "Administrative Hold") drops the label silently; the logged count shows it.
