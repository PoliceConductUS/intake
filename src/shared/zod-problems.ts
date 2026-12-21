import type { z } from "zod";

/** Each problem of a ZodError, joined by "; ": its path (when it has one), then its message. */
export function zodProblems(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length === 0
        ? issue.message
        : `${issue.path.join(".")}: ${issue.message}`,
    )
    .join("; ");
}

/**
 * How a model client's item failure begins when the answer does not fit the
 * schema. A reader tells a changed answer shape, which stops the run (owner,
 * 2026-12-22: a changed shape never fails silently), from a rejected request.
 */
export const ANSWER_DOES_NOT_FIT = "The model's answer does not fit the schema";
