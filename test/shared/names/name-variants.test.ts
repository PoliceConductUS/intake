import { describe, expect, it } from "vitest";
import {
  firstNameVariants,
  nameVariants,
  nameWords,
} from "../../../src/shared/names/name-variants.js";

const shortNames = (first: string) =>
  ({ robert: ["Bob", "Rob"], bob: ["Robert"] })[first] ?? [];

describe("nameWords", () => {
  it.each([
    ["  Sgt.  Steve   HALL ", ["sgt", "steve", "hall"]],
    ["José Muñoz", ["jose", "munoz"]],
    ["Pat O'Brien", ["pat", "obrien"]],
    ["Garcia-Lopez, J.E.", ["garcia", "lopez", "j", "e"]],
    [" -- ", []],
  ])("reads %j", (text, words) => {
    expect(nameWords(text)).toEqual(words);
  });
});

describe("firstNameVariants", () => {
  it("gives the name, its initial and its other names", () => {
    expect(firstNameVariants("Robert", shortNames)).toEqual([
      "robert",
      "r",
      "bob",
      "rob",
    ]);
  });
  it("gives nothing for a blank name", () => {
    expect(firstNameVariants(" ", shortNames)).toEqual([]);
  });
});

describe("nameVariants", () => {
  it("gives each first name with the middle name, its initial and neither", () => {
    expect(
      nameVariants(
        { first: "Bob", middle: "James", last: "Smith" },
        shortNames,
      ),
    ).toEqual([
      "bob james smith",
      "bob j smith",
      "bob smith",
      "b james smith",
      "b j smith",
      "b smith",
      "robert james smith",
      "robert j smith",
      "robert smith",
    ]);
  });
  it("never leaves out the first name", () => {
    expect(
      nameVariants({ first: "Jade", middle: "Phuong", last: "Tran" }, () => []),
    ).not.toContain("phuong tran");
  });
  it("writes a last name of two parts one way", () => {
    const variants = (last: string) =>
      nameVariants({ first: "Maria", last }, () => []);
    expect(variants("Garcia-Lopez")).toEqual(variants("Garcia Lopez"));
  });
  it("leaves out the prefix and the suffix", () => {
    expect(
      nameVariants(
        { prefix: "Sgt.", first: "Al", last: "Ray", suffix: "Jr." },
        () => [],
      ),
    ).toEqual(["al ray", "a ray"]);
  });
  it("gives nothing without a last name", () => {
    expect(nameVariants({ first: "Al", last: "" }, () => [])).toEqual([]);
  });
});
