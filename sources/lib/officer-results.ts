import type { PersonnelResult } from "../../src/cli/transform/source-transform.js";

/** The count of records that name nobody intake could link to an officer. */
export const NO_OFFICER_LINKED = "no officer linked";

/** The officers' agency_personnel rows among the results, each once. */
export function linkedPersonnel(results: readonly PersonnelResult[]): string[] {
  return [
    ...new Set(
      results.flatMap((result) =>
        "agencyPersonnelId" in result ? [result.agencyPersonnelId] : [],
      ),
    ),
  ];
}

/**
 * Why a record has no link, for its line in the log: how many times each
 * reason occurs. `notAsked` has the reason of each name that did not go to the
 * matcher.
 */
export function whyNoLink(
  results: readonly PersonnelResult[],
  notAsked: readonly string[] = [],
): string {
  const counts = new Map<string, number>();
  const add = (reason: string) =>
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  for (const result of results)
    if (!("agencyPersonnelId" in result)) add(result.reason);
  notAsked.forEach(add);
  if (counts.size === 0) return "no name found";
  return [...counts].map(([reason, count]) => `${reason} ${count}`).join(", ");
}

/**
 * The results of query `index`. `resolvePersonnel` answers every query, so a
 * missing answer is a broken invariant and throws.
 */
export function resultsOf(
  matched: readonly (readonly PersonnelResult[])[],
  index: number,
  source: string,
): readonly PersonnelResult[] {
  const results = matched[index];
  // Every query has at least one result, so an empty list is as broken as
  // a missing one.
  if (results === undefined || results.length === 0)
    throw new Error(
      `${source}: no officer results for query ${index} of ${matched.length} (invariant broken).`,
    );
  return results;
}

/**
 * Throws a named error unless `resolvePersonnel` gave exactly one answer for
 * each query. A transform checks this once, right after the call.
 */
export function checkAnswerCount(
  matched: readonly (readonly PersonnelResult[])[],
  queryCount: number,
  source: string,
): void {
  if (matched.length !== queryCount)
    throw new Error(
      `${source}: ${matched.length} officer answer(s) for ${queryCount} queries (invariant broken).`,
    );
}
