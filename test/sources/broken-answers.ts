import type {
  PersonnelResult,
  TransformDataContext,
} from "../../src/cli/transform/source-transform.js";

/** Each way the officer matcher can break the one-answer-per-query rule. */
export const brokenAnswerCounts = [
  ["too few", (answers: PersonnelResult[][]) => answers.slice(1)],
  ["too many", (answers: PersonnelResult[][]) => [...answers, []]],
] as const;

/**
 * Runs a transform whose officer matcher gives the answers `change` makes, and
 * returns the error it stopped with and the message it should have.
 */
export async function brokenAnswers(
  source: string,
  resolvePersonnel: TransformDataContext["resolvePersonnel"],
  change: (answers: PersonnelResult[][]) => PersonnelResult[][],
  run: (
    data: Pick<TransformDataContext, "resolvePersonnel">,
  ) => Promise<unknown>,
) {
  let message = "";
  const error = await run({
    resolvePersonnel: async (queries) => {
      const answers = change(await resolvePersonnel(queries));
      message = `${source}: ${answers.length} officer answer(s) for ${queries.length} queries (invariant broken).`;
      return answers;
    },
  }).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  if (message === "")
    throw new Error("The transform did not ask the officer matcher.");
  if (!(error instanceof Error))
    throw new Error(
      `The transform did not stop with an Error: ${String(error)}.`,
    );
  return { message, error };
}
