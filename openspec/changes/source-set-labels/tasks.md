## 1. Stored shape

- [ ] 1.1 Write migration `20261213000000_source_set_labels.sql`: `public.labels_valid(jsonb)` and the `labels` column on `license_action` and `agency_personnel`, with SQL tests for the valid and invalid scenarios.
- [ ] 1.2 Apply the migration locally; regenerate `src/shared/io/entity-specs.ts` and `docs/data-request-format.md`; run prettier on them.

## 2. TCOLE

- [ ] 2.1 Tests first: Administrative Hold gets "Adverse Action"; Granted gets `[]`; the 31-day, 30-day, license-before-assignment and other-license-type assignment scenarios.
- [ ] 2.2 Build the first-award map once; add `ADVERSE_ACTION_TEXTS` and the labels in `buildLicenseActions` and `buildAgencyPersonnel`; log the count of labeled actions and assignments; update the source README.

## 3. Oregon

- [ ] 3.1 Tests first: the higher-level and no-Basic scenarios, and a Basic-linked assignment within 30 days.
- [ ] 3.2 Add the job-type rule and labels to the assignment build; update the source README.

## 4. Minnesota

- [ ] 4.1 Emit `labels: []` on `AgencyPersonnel` and `LicenseAction`; update the test and README.

## 5. Licensing authority rules

- [ ] 5.1 Read Tex. Occ. Code § 1701.301, § 1701.310 and § 1701.405 and ORS 181A.490 (and the DPSST rules it names); write each rule's plain-language `text` with the exact time limit, its `citation` and the official `url`.
- [ ] 5.2 Add `rules` to the TCOLE and Oregon `LicensingAuthorities` records, with tests; recreate `site_licensing_authority_page` with `rules` and `labeled_assignment_count`, with an SQL test.

## 6. Withdrawn work

- [ ] 6.1 Mark `supply-site-display-data` tasks 3.1-3.3 and its `license-action-types` capability withdrawn, pointing to `source-set-labels`.

## 7. Data and verification

- [ ] 7.1 Transform, generate and `data up` TCOLE, Oregon and Minnesota; confirm about 1,440 labeled actions and about 18,500 labeled assignments, and that John Wolter's Administrative Hold carries "Adverse Action".
- [ ] 7.2 Transform and generate the three sources again; confirm an empty diff.

## 8. Website (separate change in `policeconduct.org`)

- [ ] 8.1 Propose and implement the website change: schema contract, the licensing authority page's rules (linked citations) and labeled-assignment count, license timeline badges, assignment row badges on personnel and agency roster pages, `label--warning` style from the shared warning token. Mark `surface-license-discipline-data` task 4.3b withdrawn.
- [ ] 8.2 Rebuild and redeploy the preview; check John Wolter's page and an Oregon assignment with a label.

## 9. Validation

- [ ] 9.1 Run `npx openspec validate source-set-labels` and `npm run validate` on the final head.
