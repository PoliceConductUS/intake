# Plan

1. Migration `20261213000000_source_set_labels.sql` with `labels_valid` and both columns; SQL integration tests for valid and invalid labels. Apply locally; regenerate the entity specs and the data request doc; prettier.
2. TCOLE: write the failing transform tests for the action and assignment scenarios; then move the first-award dates into one map, add `ADVERSE_ACTION_TEXTS`, set `labels` in `buildLicenseActions` and `buildAgencyPersonnel`, log the labeled counts; update the README.
3. Oregon: failing tests for the job-type rule; then add the rule to the assignment build; update the README.
4. Minnesota: emit `labels: []`; update its test and README.
5. Licensing authority rules: read each statute, write the rule text, citation and URL; add `rules` to the TCOLE and Oregon authority records; recreate `site_licensing_authority_page` with `rules` and `labeled_assignment_count`; tests.
6. Mark the `supply-site-display-data` license action type tasks and capability withdrawn.
7. Commit through the hook, `git town sync`.
8. Transform, generate and apply the three sources on the local database; check the counts and John Wolter's actions; generate again for an empty diff.
9. Website change in `policeconduct.org` (its own proposal and approval), then rebuild the preview and check the pages.
10. `npx openspec validate source-set-labels`; `npm run validate` on the final head.
