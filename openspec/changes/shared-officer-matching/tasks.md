## 1. Matcher

- [ ] 1.1 `src/shared/names/short-names.yaml` from `names.csv`, edited; test it on the saved party lines and record the result in `verify.md`.
- [ ] 1.2 `src/shared/names/name-variants.ts`: variants from name parts, with tests.
- [ ] 1.3 In `resolvePersonnel`: candidates, list of ranks and standard wording, longest-name rule, suffixes and ties, with tests.
- [ ] 1.4 AI question, schema, answer checks, saved answers, and runs without AI, with tests.
- [ ] 1.5 `resolvePersonnel` takes `text` and `recordDate`; remove the similarity score.

## 2. Sources

- [ ] 2.1 CourtListener, Clearinghouse, submissions, PSV, YouTube and Irving pass the text and date; remove `isPersonName` from sources.
- [ ] 2.2 News search uses `resolvePersonnel`; remove its matcher.

## 3. Verification

- [ ] 3.1 Compare each source's links before and after; show the owner what is added and removed before loading.
- [ ] 3.2 READMEs and ADR 0041.
