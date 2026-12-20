import { describe, expect, it } from "vitest";
import type { NameParts } from "../../../src/shared/names/name-variants.js";
import { createOfficerMatcher } from "../../../src/shared/names/officer-match.js";

const PAIRS: Record<string, string[]> = {
  robert: ["bob", "bobby"],
  bob: ["robert", "bobby"],
  bobby: ["bob", "robert"],
  steven: ["steve"],
  steve: ["steven"],
  joe: ["joseph"],
  joseph: ["joe"],
};
const match = createOfficerMatcher((first) => PAIRS[first] ?? []);
const officer = (
  first: string,
  middle: string | null,
  last: string,
  suffix: string | null = null,
) => ({
  personnelId: [first, middle, last, suffix].join("/"),
  name: { first, middle, last, suffix } satisfies NameParts,
});

describe("matchOfficer", () => {
  it.each([
    ["Sgt.  Steve Hall", officer("Steven", "P", "Hall")],
    ["Emanuel Preston Gibson", officer("Emanuel", null, "Gibson")],
    ["Jeffrey Wayne Cotton", officer("Jeffrey", "W", "Cotton")],
    ["Bob J Smith", officer("Robert", "James", "Smith")],
    ["R. SMITH #4412", officer("Robert", "James", "Smith")],
    ["Smith, Robert J.", officer("Robert", "James", "Smith")],
    ["Officer Smith, Robert", officer("Robert", "James", "Smith")],
    ["Maria Garcia Lopez", officer("Maria", null, "Garcia-Lopez")],
    ["José Muñoz", officer("Jose", null, "Munoz")],
    ["Tim Marshal", officer("Tim", null, "Marshal")],
    ["John Smith, Jr.", officer("John", null, "Smith", "Jr.")],
    ["John Smith, Jr.", officer("John", null, "Smith")],
    ["John Smith", officer("John", null, "Smith", "Sr.")],
    ["John Smith III", officer("John", null, "Smith", "F")],
    [
      "John Smith, individually and in his official capacity",
      officer("John", null, "Smith"),
    ],
  ])("matches %s", (text, one) => {
    expect(match(text, [one])).toEqual({ status: "matched", officer: one });
  });

  it.each([
    ["Robert Thomas Smith", officer("Robert", "James", "Smith")],
    ["Jesus A. Perez", officer("Austin", "M", "Perez")],
    ["Jade Phuong Tran", officer("Phuong", "T", "Tran")],
    ["John Smith, Sr.", officer("John", null, "Smith", "Jr.")],
    ["Thomas M Moeller", officer("Michael", "C", "Thomas")],
    ["Regional Director  Joe Longway", officer("Joseph", "C", "Longway")],
    ["The Bob Perry Miller Company", officer("Robert", null, "Miller")],
  ])("needs the name in %s", (text, one) => {
    expect(match(text, [one])).toEqual({ status: "name-needed" });
  });

  it.each([
    ["Rob Smithson", officer("Robert", null, "Smith")],
    ["City of Irving", officer("Robert", null, "Smith")],
    ["Ana Ramirez", officer("Juan", null, "Ramirez")],
  ])("finds no officer in %s", (text, one) => {
    expect(match(text, [one])).toEqual({
      status: "no-match",
      reason: "no-officer",
    });
  });

  it("decides by the name read from the text", () => {
    const longway = officer("Joseph", "C", "Longway");
    const tran = officer("Phuong", "T", "Tran");
    expect(
      match("Regional Director  Joe Longway", [longway], "Joe Longway"),
    ).toEqual({ status: "matched", officer: longway });
    expect(match("Jade Phuong Tran", [tran], "Jade Phuong Tran")).toEqual({
      status: "no-match",
      reason: "no-officer",
    });
  });

  it("links neither of two officers who fit", () => {
    expect(
      match("Bob Smith", [
        officer("Robert", null, "Smith"),
        officer("Bobby", null, "Smith"),
      ]),
    ).toEqual({ status: "no-match", reason: "several-officers" });
  });

  it("is not stopped by an officer who does not fit", () => {
    const one = officer("Robert", "J", "Smith");
    expect(
      match("Robert J Smith", [one, officer("Robert", "T", "Smith")]),
    ).toEqual({ status: "matched", officer: one });
  });
});
