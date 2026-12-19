## 1. Schema

- [ ] 1.1 Migration `supabase/migrations/<timestamp>_agency_alternate_name.sql` per `design.md` decision 1; run `npm run lint:sql`.
- [ ] 1.2 Entity spec and envelope for `AgencyAlternateName` (`src/shared/io/entity-specs.ts`, generated envelope types), with no generated ID.

## 2. Recording names

- [ ] 2.1 Failing tests, then the Agency import records a source's own spelling per decision 2 (spec "A source's own spelling is an alternate name").
- [ ] 2.2 Failing tests, then `org/policeconduct/manual` accepts `AgencyAlternateName` records (decision 3).
- [ ] 2.3 Test that intake never deletes an alternate name (decision 6).

## 3. Using names

- [ ] 3.1 Failing tests, then `acquire.ts:partyNames` searches alternate names (decision 4).
- [ ] 3.2 Failing tests, then `resolveAgency` matches alternate names in the state and gives no match on a tie (decision 5).

## 4. Data

- [ ] 4.1 Apply the migration locally; `data generate` and `data up` for each agency source; record in `verify.md` the alternate names added per source.
- [ ] 4.2 CourtListener acquire, transform, generate and up; record in `verify.md` the searches made and dockets added.

## 5. Validation

- [ ] 5.1 `npm run validate` and `npx openspec validate agency-alternate-names --strict` on the final head.
