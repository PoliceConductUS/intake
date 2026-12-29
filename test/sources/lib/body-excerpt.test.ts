import { describe, expect, it } from "vitest";
import { bodyExcerpt } from "../../../sources/lib/body-excerpt.js";

describe("bodyExcerpt", () => {
  it.each([
    ["text", "not found", "not found"],
    ["an object", { detail: "x" }, '{"detail":"x"}'],
    ["no body", undefined, "undefined"],
  ])("gives %s as text", (_kind, body, text) => {
    expect(bodyExcerpt(body)).toBe(text);
  });

  it("cuts a long body to 200 characters", () => {
    expect(bodyExcerpt("a".repeat(201))).toBe(`${"a".repeat(200)}…`);
  });
});
