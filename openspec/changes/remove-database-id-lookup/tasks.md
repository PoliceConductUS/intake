## Implementation

- [x] Tests: for AuthorityLicense, License, ArrestProfile and AgencyArrestProfile, an unmapped record gets a new cuid2 and no database read happens, even when a row with the same unique columns exists.
- [x] `resolver-kit.ts`: remove the database link and `findIdByBusinessKey` from `BusinessKeyIdBackend`.
- [x] `data-context.ts`: remove `findIdByBusinessKey`. `current-row-reader.ts`: remove `getByColumns`.
- [x] `coverage-resolvers.ts`: mint when the mapping has no entry.
- [x] Tests that seeded a database row to supply an ID seed the mapping instead.
- [x] The fake database client in `test/import/artifacts/data-context.test.ts` throws on a single-row query by column values, so any return of the lookup fails the identity tests.

## Validate

- [x] Run `npm run validate`, including OpenSpec validation. No migration or loaded data changes.
