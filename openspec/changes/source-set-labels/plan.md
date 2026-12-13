# Plan

1. Migration with the explanation table, `labels`, `days_to_license` and both views; SQL tests. Add the `LicensingAuthorityExplanation` kind; regenerate; add the `labels` resolver.
2. TCOLE: failing tests; read the statutes; explanations, action labels, `days_to_license` and wait labels; README.
3. Oregon: failing tests; read ORS 181A.490; job type rule, `days_to_license`, wait labels, explanation; README.
4. Minnesota: empty labels, null `days_to_license`.
5. Mark the withdrawn `supply-site-display-data` work.
6. Commit to `site-data-from-intake` through the hook; `git town sync`.
7. Apply locally; generate and apply the three sources; check counts and pages' data; generate again for an empty diff.
8. Website on `ddl-openspec`: schema contract, badges, explanations, box plot; commit, sync; rebuild `pr-58` and check pages.
9. Validate both repos on their final heads.
