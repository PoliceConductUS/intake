import type { z } from "zod";

/** Each problem of a ZodError on one line: the path, then the message. */
export function zodProblems(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length === 0
        ? issue.message
        : `${issue.path.join(".")}: ${issue.message}`,
    )
    .join("; ");
}
