import { describe, expect, it } from "vitest";
import { textKey } from "../../../src/shared/names/text-marks.js";

describe("textKey", () => {
  it.each([
    ["Regional Director  Joe Longway", "REGIONAL DIRECTOR Joe. Longway"],
    ["Pat O'Brien", "Pat O’Brien"],
    ["Pat O'Brien", "Pat OBrien"],
    ["Robert “Bob” Smith", "Robert 'Bob' Smith"],
    ["José Muñoz", "Jose Munoz"],
  ])("%s and %s are one text", (one, other) => {
    expect(textKey(one)).toBe(textKey(other));
  });
  it.each([
    ["John & James Smith", "John James Smith"],
    ["Robert Jones, Smith", "Robert Jones Smith"],
    ["Robert/Mary Smith", "Robert Mary Smith"],
    ["Robert; Mary Smith", "Robert Mary Smith"],
    ['Robert "Bob" Smith', "Robert Bob Smith"],
    ["Robert (Bob) Smith", "Robert Bob Smith"],
  ])("%s and %s are two texts", (one, other) => {
    expect(textKey(one)).not.toBe(textKey(other));
  });
});
