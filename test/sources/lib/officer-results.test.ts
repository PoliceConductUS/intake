import { describe, expect, it } from "vitest";
import {
  checkAnswerCount,
  resultsOf,
} from "../../../sources/lib/officer-results.js";

describe("resultsOf", () => {
  it("returns the answer of the query", () => {
    expect(resultsOf([[{ reason: "no-officer" }]], 0, "a/b")).toEqual([
      { reason: "no-officer" },
    ]);
  });

  it("throws a named error when the query's answer is an empty list: every query has at least one result", () => {
    expect(() => resultsOf([[]], 0, "a/b")).toThrow(
      "a/b: no officer results for query 0 of 1 (invariant broken).",
    );
  });

  it("throws a named error when the query has no answer", () => {
    expect(() => resultsOf([[]], 1, "a/b")).toThrow(
      "a/b: no officer results for query 1 of 1 (invariant broken).",
    );
  });
});

describe("checkAnswerCount", () => {
  it("passes one answer for each query", () => {
    expect(() => checkAnswerCount([[], []], 2, "a/b")).not.toThrow();
  });

  it.each([
    [1, "a/b: 1 officer answer(s) for 2 queries (invariant broken)."],
    [3, "a/b: 3 officer answer(s) for 2 queries (invariant broken)."],
  ])("throws a named error for %i answers to 2 queries", (count, message) => {
    expect(() =>
      checkAnswerCount(
        Array.from({ length: count }, () => []),
        2,
        "a/b",
      ),
    ).toThrow(message);
  });
});
