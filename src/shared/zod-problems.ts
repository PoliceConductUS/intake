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
