import type { PersonnelResult } from "../../src/cli/transform/source-transform.js";

/** The count of records that name nobody intake could link to an officer. */
export const NO_OFFICER_LINKED = "no officer linked";

/** The officers' jobs among the results, each once. */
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
 * reason occurs, with the names that several officers fit. `notAsked` has the
 * reason of each name that did not go to the matcher.
 */
export function whyNoLink(
  results: readonly PersonnelResult[],
  notAsked: readonly string[] = [],
): string {
  const counts = new Map<string, number>();
  const severalFit = new Set<string>();
  const add = (reason: string) =>
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  for (const result of results) {
    if ("agencyPersonnelId" in result) continue;
    add(result.reason);
    if (result.reason === "several-officers" && result.name !== undefined)
      severalFit.add(result.name);
  }
  notAsked.forEach(add);
  if (counts.size === 0) return "no name found";
  return [...counts]
    .map(([reason, count]) =>
      reason === "several-officers" && severalFit.size > 0
        ? `${reason} ${count} (${[...severalFit].join("; ")})`
        : `${reason} ${count}`,
    )
    .join(", ");
}
