# Plan

1. Migration with the explanation table and `labels`; SQL tests. Add the `LicensingAuthorityExplanation` kind; regenerate; add the `labels` resolver.
2. TCOLE: failing tests; read the statutes; explanation, action labels and wait labels; README.
3. Oregon: failing tests; read ORS 181A.490; job type rule, wait labels, explanation; README.
4. Minnesota: empty labels.
5. Mark the withdrawn `supply-site-display-data` work.
6. Commit to `site-data-from-intake` through the hook; `git town sync`.
7. Apply locally; generate and apply the three sources; check counts; generate again for an empty diff.
8. Website on `ddl-openspec`: schema contract, badges on the personnel page, explanations on the authority page; commit, sync; rebuild `pr-58` and check pages.
9. Validate both repos on their final heads.
