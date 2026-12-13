# Design

## Stored shape

Migration `20261213000000_source_set_labels.sql`:

- `public.labels_valid(value jsonb) returns boolean`, immutable: true when `value` is a JSON array whose every element is an object with exactly the keys `text` and `tone`, `text` a string that is not blank after trimming, and `tone` the string `warning`.
- `alter table public.license_action add column labels jsonb not null default '[]'::jsonb check (public.labels_valid(labels))`.
- `alter table public.agency_personnel add column labels jsonb not null default '[]'::jsonb check (public.labels_valid(labels))`.

`warning` is the only tone because it is the only one asked for. A new tone is a migration that widens `labels_valid`.

Regenerate `src/shared/io/entity-specs.ts` and `docs/data-request-format.md` (`npm run generate:envelope-types`, `npm run generate:data-request-doc`, then prettier). The `labels` field is written like any other field: the entity facade writes it when the source supplies it, and `data_source_values.labels` credits that source. One source writes each license action and assignment, so the credit does not change between sources.

## Setting and removing

A source emits `labels` on every `LicenseAction` and `AgencyPersonnel` record it writes: the labels it sets, or `[]`. Removing a label is emitting the record without it. There is no separate remove step and no central list of labels.

Label order is the order the source emits. Each transform emits labels in a fixed order so a repeated generate gives an empty diff.

## TCOLE rules

In `sources/gov/texas/tcole/transform.ts`:

- `buildLicenseActions`: `labels` is `[{ text: "Adverse Action", tone: "warning" }]` when the trimmed `LICENSE_ACTION` text equals `Administrative Hold`, else `[]`. The texts that get "Adverse Action" are a named constant, `ADVERSE_ACTION_TEXTS`, holding only `Administrative Hold`; the owner adds texts to it.
- `buildAgencyPersonnel`: for a Services row whose canonical license type (`canonicalLicenseType`) is `Peace Officer`, `Jailer` or `Telecommunications Operator`, compare `ST_DATE` with that person's first `DATE_AWARDED` for the same license, the value `buildLicenses` already stores as `first_awarded`. When the award is more than 30 days after the start, `labels` is `[{ text: "Started <n> days before license granted", tone: "warning" }]`, where `<n>` is the whole number of days, written with `en-US` digit grouping (for example `1,204`). Otherwise, or when either date is missing, `labels` is `[]`.

The first-award dates move into one map built before both functions, so the assignment rule and `License.first_awarded` read the same value.

## Oregon rule

In `sources/net/bpl-orsnapshot/www/public-inquiry-cj/transform.ts`, an assignment links to the certification held at its end (`licenseAt(awards, episode.endDate)`), often a higher level such as `Police Officer Advanced`. The rule compares with the entry certification of the same job type:

- The job type is the linked certification name without its last word when that word is a level: `Basic`, `Intermediate`, `Advanced`, `Supervisory`, `Management` or `Executive`.
- The entry certification is `<job type> Basic`. The rule uses the person's first award of it.
- When that award is more than 30 days after the episode's `start_date`, `labels` is the same "Started <n> days before license granted" label; otherwise, or when the person holds no Basic certification of that type, `[]`.

## Minnesota

`sources/com/site/my/mnitservices/post-license-search/transform.ts` emits `labels: []` on its `AgencyPersonnel` and `LicenseAction` records.

## Licensing authority rules and count

Same migration:

- `public.authority_rules_valid(value jsonb) returns boolean`, immutable: a JSON array whose elements are objects with exactly the keys `text`, `citation` and `url`, each a string that is not blank after trimming, `url` starting with `https://`.
- `alter table public.licensing_authority add column rules jsonb not null default '[]'::jsonb check (public.authority_rules_valid(rules))`.
- `site_licensing_authority_page` is recreated with `rules` and `labeled_assignment_count`: the number of `agency_personnel` rows whose `labels` is not `[]` and whose `license_id` reaches the authority through `license` and `authority_license`. Only the "Started <n> days" rule labels assignments today; a second assignment label would need its own count.

The source that writes the authority record sets `rules` in its `LicensingAuthorities` artifact, in a fixed order:

- TCOLE: a peace officer must hold a license before appointment (Tex. Occ. Code § 1701.301); a county jailer may be appointed before licensing and must be licensed within the time the statute sets (Tex. Occ. Code § 1701.310); a telecommunicator likewise (Tex. Occ. Code § 1701.405).
- Oregon: a police, corrections, parole and probation officer or telecommunicator may be employed before certification and must be certified within the time the statute sets (ORS 181A.490 and the DPSST rules it names).

Each `text` states the rule in plain words at an 8th-grade reading level, including the time limit, and each `url` points to the official statute page (`statutes.capitol.texas.gov` for Texas, `oregonlegislature.gov` for Oregon). Before the text is written, the implementer reads each statute and states the limit exactly as the statute does; the sketches above are not the final text.

## Wording

"Adverse Action" is the owner's text. "Started <n> days before license granted" states two stored dates and nothing else: it makes no claim about legality, duty status or danger (Data Interpretation Standards).

## Website

A separate change in `policeconduct.org`:

- `scripts/validate-schema-contract.mjs` requires both columns, not null.
- `src/lib/data/licensing.ts` reads `license_action.labels` into each timeline entry. `src/components/LicenseTimeline.astro` renders each label's `text` as a badge, with class `label--<tone>`.
- The assignment loaders for personnel and agency roster pages read `agency_personnel.labels`; the assignment rows render the badges the same way.
- `label--warning` uses the shared warning color token from `DESIGN.md`. No inline CSS.

## Withdrawn

`supply-site-display-data` tasks 3.1-3.3 and the `license-action-types` capability, and website task `surface-license-discipline-data` 4.3b, are marked withdrawn with a pointer to this change.

## Risks

- About 7,600 TCOLE peace officer labels fall on assignments that started before 2010. The data cannot show whether those dates are accurate; the label states them as recorded.
- A source text change (for example TCOLE renaming "Administrative Hold") drops the label silently. The TCOLE transform logs the count of labeled actions so a drop to zero shows in the run log.
