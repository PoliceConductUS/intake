import { describe, expect, it } from "vitest";
import {
  nameVariants,
  nameWords,
} from "../../../src/shared/names/name-variants.js";

const shortNames = (first: string) =>
  first.toLowerCase() === "robert" ? ["bob", "rob"] : [];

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

describe("nameVariants", () => {
  it("gives the variants of each part, as written first", () => {
    expect(
      nameVariants(
        {
          first: "Robert",
          middle: "Lee Ann",
          last: "Garcia-Lopez",
          suffix: "Jr.",
        },
        shortNames,
      ),
    ).toEqual({
      first: ["robert", "r", "bob", "rob"],
      middle: [
        ["lee", "l"],
        ["ann", "a"],
      ],
      last: ["garcia lopez"],
      suffix: ["jr"],
    });
  });
  it("gives both spellings of initials", () => {
    expect(
      nameVariants({ first: "K.C.", last: "Smith" }, () => []).first,
    ).toEqual(["k c", "kc", "k"]);
  });
  it("gives nothing for a blank part", () => {
    expect(nameVariants({ first: " ", last: "" }, shortNames)).toEqual({
      first: [],
      middle: [],
      last: [],
      suffix: [],
    });
  });
});
