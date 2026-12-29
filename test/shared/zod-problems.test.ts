import { describe, expect, it } from "vitest";
import { z } from "zod";
import { zodProblems } from "../../src/shared/zod-problems.js";

describe("zodProblems", () => {
  it("puts each problem on its own part, with its path when it has one", () => {
    const read = z
      .object({ id: z.string(), names: z.array(z.string()) })
      .safeParse({ id: 1, names: ["a", 2] });
    if (read.success) throw new Error("The value was read.");
    expect(zodProblems(read.error)).toBe(
      "id: Invalid input: expected string, received number; names.1: Invalid input: expected string, received number",
    );
  });

  it("gives only the message of a problem with no path", () => {
    const read = z.string().safeParse(null);
    if (read.success) throw new Error("The value was read.");
    expect(zodProblems(read.error)).toBe(
      "Invalid input: expected string, received null",
    );
  });
});
