## 1. Stored shape

- [ ] 1.1 Migration `20261213000000_source_set_labels.sql`: `licensing_authority_explanation`, `labels_valid`, `labels` on both tables, `agency_personnel.days_to_license`, `site_licensing_authority_page` with explanations, `site_agency_license_wait`; SQL tests for the shape and summary scenarios.
- [ ] 1.2 Add `LicensingAuthorityExplanation` to the entity spec generator, resolver registry and `data reset`; regenerate the I/O modules, `entity-specs.ts` and `docs/data-request-format.md`.
- [ ] 1.3 `labels` resolver: resolve each `explanation_id` source name, resolve-or-fail; tests.

## 2. TCOLE

- [ ] 2.1 Tests first: action labels, `days_to_license` scenarios, wait label at 30 and 31 days, explanations emitted.
- [ ] 2.2 Read Tex. Occ. Code § 1701.301, § 1701.310 and § 1701.405; write the explanation text and citations.
- [ ] 2.3 Implement in `transform.ts`; log labeled counts; update the README.

## 3. Oregon

- [ ] 3.1 Tests first: job type, higher-level, no-Basic and wait label scenarios, explanation emitted.
- [ ] 3.2 Read ORS 181A.490 and the DPSST rules it names; write the explanation text and citations.
- [ ] 3.3 Implement; update the README.

## 4. Minnesota

- [ ] 4.1 Emit `labels: []` and null `days_to_license`; update the test and README.

## 5. Withdrawn work

- [ ] 5.1 Mark `supply-site-display-data` tasks 3.1-3.3 and its `license-action-types` capability withdrawn, pointing to `source-set-labels`.

## 6. Data

- [ ] 6.1 Apply the migration; transform, generate and `data up` TCOLE, Oregon and Minnesota; check the label counts, John Wolter's Administrative Hold, and `site_agency_license_wait` for TMC PD.
- [ ] 6.2 Generate the three sources again; confirm an empty diff.

## 7. Website (PR #58)

- [ ] 7.1 Schema contract; label badges with explanation links; explanations on the licensing authority page; box plot in agency statistics. Mark `surface-license-discipline-data` task 4.3b withdrawn.
- [ ] 7.2 Rebuild and redeploy `pr-58`; check John Wolter's page, the TCOLE and Oregon authority pages, and an agency with a box plot.

## 8. Validation

- [ ] 8.1 `npx openspec validate source-set-labels`; `npm run validate` on the final heads of both repos.
