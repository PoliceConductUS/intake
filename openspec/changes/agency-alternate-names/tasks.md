## 1. Schema

- [x] 1.1 Migration `supabase/migrations/<timestamp>_agency_alternate_name.sql` per `design.md` decision 1; run `npm run lint:sql`.
- [x] 1.2 Entity spec and envelope for `AgencyAlternateName` (`src/shared/io/entity-specs.ts`, generated envelope types).

## 2. Recording names

- [x] 2.1 Failing tests, then the Agency import records a source's own spelling per decision 2 (spec "A source's own spelling is an alternate name").
- [x] 2.2 Test that intake never deletes an alternate name (decision 6).

## 3. Using names

- [x] 3.1 Failing tests, then `resolveAgency` matches alternate names in the state and gives no match on a tie (decision 5).

## 4. Data

- [ ] 4.1 Apply the migration locally; `data generate` and `data up` for each agency source; record in `verify.md` the alternate names added per source.

## 5. Validation

- [ ] 5.1 `npm run validate` and `npx openspec validate agency-alternate-names --strict` on the final head.
