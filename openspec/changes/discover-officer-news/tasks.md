## 1. Requirements

- [x] 1.1 Move the discovery and publication requirements from the website's `publish-release-news` change.

## 2. Read the pages

- [x] 2.1 Read officers, agency_personnel rows and shown news from the pages and save them once per release.
- [x] 2.2 Start the saved page data when the release has none; start from no aliases and write `alias.json` only when a new alias is recorded.
- [x] 2.3 Read `release-snapshot` as `{releaseId, artifacts}`.

## 3. Verification

- [x] 3.1 Compare the result with the roster file of the website build of 2026-12-10.
- [ ] 3.2 Run the Action against the promoted website release before enabling its schedule (website task 4.2).
