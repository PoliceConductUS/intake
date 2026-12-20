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
  it("reads the list", () => {
    const names = loadShortNames();
    expect([...names("robert")]).toContain("bob");
    expect([...names("bob")]).toContain("robert");
  });
});
