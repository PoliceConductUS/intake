## Why

The owner decided on 2026-11-22 that the website is a generated view of the database. It must not filter, select, connect, normalize or decide page content. Website commit `84c5cec` removed those decisions, so pages now lose employment status, report agency, case status, adverse license actions and other details. Counts and page selection still live in website loaders and in the website script `scripts/refresh-build-projections.mjs`. Intake must now supply every missing fact, and the database must define the selection rules, the foreign-key chains and the public counts, so the site only reads them.

## What Changes

- **New fact columns, filled by intake:** `civil_cases.status`, `agency_phone_numbers.kind`, `location_path.state_code`, `location_path.administrative_area_kind_id`. `personnel.deceased_message` becomes required for every deceased person.
- **License action types:** Superseded by `source-set-labels` (owner, 2026-12-13): each source sets labels on its own license actions; there are no license action type tables. Original text: two manual-records tables, `license_action_type` (the collapsed set, each with a category such as discipline, commendation or other) and `license_action_text` (every exact source action text, linked to one type). `license_action.license_action_type_id` links each action. Intake fails on an action text with no `license_action_text` row.
- **Annotation message codes:** every `data_annotation` row names a `message_code`. The manual-records table `data_annotation_message` maps the code to the public message. The site joins it. This builds on `type-annotation-envelopes`.
- **Text standardization:** intake standardizes the stored text listed in the corrections queue through manual `StandardValue` records. Each change is recorded as a correction annotation.
- **Page views:** `site_agency_page`, `site_location_page`, `site_personnel_page`, `site_personnel_listing`, `site_federal_branch`, `site_report_page`, `site_civil_case_page`, `site_topic_page`. Which pages exist comes from `page_path` (`publish-from-selected-agencies`). Current status comes from `employment_status()`.
- **Foreign-key chain views:** `site_agency_staff_other_civil_case`, built from base tables, and the report, case and assignment joins the site follows.
- **Public count views:** `site_agency_personnel_employment` in `supabase/migrations/20261122000000_site_public_counts.sql`; `site_agency_count`, `site_federal_agency_count`, `site_personnel_state_count`, `site_personnel_count`, `site_location_count` and `site_licensing_authority_count` in `supabase/migrations/20261123200000_site_page_views.sql`. An agency's report, civil-case and discipline counts are computed in `site_agency_page`, a person's report and discipline counts in `site_personnel_page`. The other columns listed in `design.md` D8 are still to do.
- **Which page shows an annotation:** intake attaches each annotation to the linked person, else the linked agency, else the record whose page shows it, else the licensing authority (owner, 2026-11-22), and writes its links to the connected records as site paths with labels.
- **Page-shaped views:** one materialized view per page type (for example `site_agency_page`, `site_location_page`, `site_personnel_page`), list views read by a parent path, `site_state_map` for the home and `/personnel/` maps, `site_annotation`, and `page_path` (`publish-from-selected-agencies`), which replaces `build_page_payload`. `location_path.segment` and `site_location_state` remove every path split. Annotations store the page they attach to and display-safe values. `page_path` names each page's record (`entity_kind`, `entity_id`) so the website build can derive redirects from the previous release; intake stores no redirects. See `design.md`, "Page-shaped views".
- **Build projections move to the database:** `page_path` replaces `build_page_payload` and `site_location_ancestor` replaces `location_path_closure`; `publish-from-selected-agencies` drops `build_page_payload`, `location_path_closure` and `agency_zip_index`. One function, `public.refresh_site_projections(as_of)`, refreshes the materialized views. **BREAKING** for the website: its projection script can no longer write these relations.

## Capabilities

### New Capabilities

- `site-display-facts`: Fact columns intake fills for the site: civil case status, phone kind, state code, administrative-area kind and deceased message.
- `license-action-types`: Superseded by `source-set-labels` (owner, 2026-12-13): each source sets labels on its own license actions; there are no license action type tables. Original text: Manual license action texts and types, the link from `license_action`, and failure on unknown text.
- `annotation-message-codes`: The message code on each annotation and the codes the corrections queue needs.
- `stored-text-standardization`: Manual standard values, their application during `data generate`, and the correction annotation for each change.
- `site-page-selection-views`: Views that read each page from `page_path` and give the records a page lists, and views for foreign-key chains.
- `site-public-counts`: Views that define every public count from stored data.
- `person-annotation-attachment`: Superseded by D11 (owner, 2026-11-22): an annotation about a person is attached to the person (`data_annotation.personnel_id`); intake sets one attachment column by the D11 order. Original text: Annotations about a person are attached to the licensing authority and keep the person link.
- `site-page-views`: Materialized page and list views shaped to each page, the state map view, `page_path`, and the state of each location from the parent chain. Intake stores no redirects: the website build derives them (owner, 2026-11-22, final; `design.md`, "Page-shaped views").
- `annotation-page-attachment`: Annotation attachment columns, display-safe values, type labels, and the `site_annotation` view.
- `site-build-projections`: `page_path` and `site_location_ancestor` in place of `build_page_payload` and `location_path_closure`, and the refresh function.

### Modified Capabilities

- `agency-status`: Stored agency status becomes a standardized word, and the original source text is kept in a correction annotation.

## Impact

- **Supabase migrations:** new columns and constraints on `civil_cases`, `agency_phone_numbers`, `location_path`, `personnel`, `license_action` and `data_annotation` (including `data_annotation.licensing_authority_id`). New tables `administrative_area_kind` and `data_annotation_message` (`license_action_type` and `license_action_text` are superseded by `source-set-labels`, owner, 2026-12-13), each with its `meta.catalog` role in the migration that adds it. New views and materialized views.
- **Intake sources:** every producer of `CivilCase` (status), `AgencyPhoneNumber` (kind), the Census location source (state code, area kind), and every annotation producer (message code, and the attachment column by D11). `LicenseAction` (type) and the licensing authority for annotations about a person are superseded (`source-set-labels`, owner, 2026-12-13; D11, owner, 2026-11-22). The manual source gains the new manual kinds.
- **Generated contracts:** envelope types and import schemas are regenerated (`npm run generate:envelope-types`).
- **Data reset:** required. New `NOT NULL` columns are filled by regenerating every source through `data reset`; no migration backfills rows.
- **Production migration plan:** the production database is rebuilt the same way, then the website follow-up deploys. The website breaks between the two steps; the owner accepted breakage that is fixed afterward (2026-11-20 to 2026-11-22).
- **Downstream contract (website, cross-repo, not intake tasks):** listed in `design.md`, section "Website follow-up".
- **Related changes:** `publish-from-selected-agencies` (employment status, selection, `page_path`, the refresh), `type-annotation-envelopes` (message table), `import-arrest-records` (arrest tables replace arrest profiles), `unknown-officer-records` (records with a known agency and unknown officer).
- **Open questions:** listed in `design.md`.
