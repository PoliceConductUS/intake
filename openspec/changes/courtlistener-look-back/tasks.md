## 1. Rule

- [x] 1.1 `acquire-data-context.ts:agencies` returns `earliestCurrentStart`; integration test with current and former officers.
- [x] 1.2 `acquire.ts` searches from that date and no longer reads `COURTLISTENER_MIN_YEAR`; tests, README and `.env.example`.
- [x] 1.3 `transform.ts` links no officer whose job at the agency started after the case was filed; tests and READMEs.

## 2. Data

- [x] 2.1 Measure how many more dockets the new dates return, on a sample, and record it in `verify.md`.
- [ ] 2.2 Acquire, transform, generate and up; record the cases added in `verify.md`. Not run on its own: tasks 2.2 and 2.3 of `courtlistener-agency-search` do it, after the owner has seen the links.
