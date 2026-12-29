import { describe, expect, it } from "vitest";
import {
  loadShortNames,
  shortNamesFrom,
} from "../../../src/shared/names/short-names.js";

describe("short names", () => {
  it("looks names up in both directions", () => {
    const names = shortNamesFrom({ edward: ["ed"], eduardo: ["ed"] });
    expect([...names("edward")]).toEqual(["ed"]);
    expect([...names("ed")]).toEqual(["edward", "eduardo"]);
    expect([...names("maria")]).toEqual([]);
  });
  it.each(["K.C.", "K. C.", "KC"])(
    "reads %s without punctuation",
    (written) => {
      const names = loadShortNames();
      expect([...names(written)]).toEqual(["casey", "kasey"]);
      expect([...names("Kasey")]).toEqual(["k c", "kc"]);
    },
  );
  it("has short forms and not pairs of two different names", () => {
    const names = loadShortNames();
    expect([...names("robert")]).toEqual(
      expect.arrayContaining(["bob", "robbie"]),
    );
    expect([...names("bob")]).toEqual(
      expect.arrayContaining(["robert", "bobby"]),
    );
    expect([...names("francisco")]).toContain("frank");
    for (const [one, other] of [
      ["robert", "bill"],
      ["robert", "billy"],
      ["robert", "rupert"],
      ["michael", "micah"],
    ] as const)
      expect([...names(one)]).not.toContain(other);
  });
});
