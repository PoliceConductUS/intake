import type {
  PersonnelQuery,
  PersonnelResult,
  TransformDataContext,
} from "../../src/cli/transform/source-transform.js";

/**
 * A `resolvePersonnel` for tests: `find` gives an officer's agency_personnel row, or the whole
 * list of results, for a query; undefined is `no-officer`.
 */
export function personnelResolver(
  find: (query: PersonnelQuery) => string | PersonnelResult[] | undefined,
): TransformDataContext["resolvePersonnel"] {
  return async (queries) =>
    queries.map((query) => {
      const found = find(query);
      if (found === undefined) return [{ reason: "no-officer" }];
      return typeof found === "string" ? [{ agencyPersonnelId: found }] : found;
    });
}
