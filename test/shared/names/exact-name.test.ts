import { describe, expect, it } from "vitest";
import {
  officerNamed,
  readLastFirstName,
} from "../../../src/shared/names/exact-name.js";

const officer = (
  first: string,
  last: string,
  middle: string | null = null,
  suffix: string | null = null,
) => ({ name: { first, middle, last, suffix } });

const named = (text: string, officers: ReturnType<typeof officer>[]) => {
  const name = readLastFirstName(text);
  return name === null ? undefined : officerNamed(name, officers);
};

describe("readLastFirstName", () => {
  it('reads "LAST,FIRST MIDDLE"', () => {
    expect(readLastFirstName("TORRES,ARTURO L")).toMatchObject({
      last: "torres",
      given: ["arturo", "l"],
      suffix: null,
    });
  });

  it("gives null for a name with no comma", () => {
    expect(readLastFirstName("AGENT MILLER")).toBeNull();
    expect(readLastFirstName("MEHDI")).toBeNull();
  });

  it("gives null for a name with no last name or no first name", () => {
    expect(readLastFirstName(",ARTURO")).toBeNull();
    expect(readLastFirstName("TORRES,")).toBeNull();
  });

  it("reads a suffix after the first name, and it is no middle name", () => {
    expect(readLastFirstName("LOPEZ,ROBERTO JR.")).toMatchObject({
      last: "lopez",
      given: ["roberto"],
      suffix: "jr",
    });
  });

  it.each([
    ["MALONE,KARLI", "MALONE, KARLI"],
    ["LOPEZ,ROBERTO JR.", "LOPEZ,ROBERTO JR"],
    ["DE LA CRUZ,ANA", "DELACRUZ,ANA"],
    ["GARCIA-LOPEZ,ANA", "garcia lopez, ana"],
    ["MUÑOZ,JOSÉ", "MUNOZ,JOSE"],
  ])("reads %j and %j as the same name", (left, right) => {
    expect(readLastFirstName(left)!.key).toBe(readLastFirstName(right)!.key);
  });

  it.each([
    ["TORRES,ARTURO", "TORRES,ARTURO L"],
    ["HOPSON,SABINE", "BROWN,SABINE"],
    ["LOPEZ,ROBERTO", "LOPEZ,ROBERTO JR"],
  ])("reads %j and %j as two names", (left, right) => {
    expect(readLastFirstName(left)!.key).not.toBe(
      readLastFirstName(right)!.key,
    );
  });
});

describe("officerNamed: the exact-name rule", () => {
  it("is the officer with the same first and last name", () => {
    const jones = officer("Matthew", "Jones", "Ray");
    expect(named("JONES,MATTHEW", [jones, officer("Mark", "Jones")])).toBe(
      jones,
    );
  });

  it("does not count capitals, accents or punctuation", () => {
    const munoz = officer("José", "Muñoz");
    const obrien = officer("Pat", "O'Brien");
    expect(named("MUNOZ,JOSE", [munoz, obrien])).toBe(munoz);
    expect(named("OBRIEN,PAT", [munoz, obrien])).toBe(obrien);
    expect(named("O'BRIEN, PAT.", [munoz, obrien])).toBe(obrien);
  });

  it("does not count spaces and hyphens in a last name", () => {
    const cruz = officer("Ana", "De La Cruz");
    const lopez = officer("Ana", "Garcia-Lopez");
    expect(named("DELACRUZ,ANA", [cruz, lopez])).toBe(cruz);
    expect(named("GARCIA LOPEZ,ANA", [cruz, lopez])).toBe(lopez);
    expect(named("GARCIALOPEZ,ANA", [cruz, lopez])).toBe(lopez);
  });

  it("reads a suffix and does not compare it", () => {
    const lopez = officer("Roberto", "Lopez", null, "Jr");
    expect(named("LOPEZ,ROBERTO JR.", [lopez])).toBe(lopez);
    expect(named("LOPEZ,ROBERTO JR", [lopez])).toBe(lopez);
    expect(named("LOPEZ,ROBERTO", [lopez])).toBe(lopez);
  });

  it("fits no short name", () => {
    expect(
      named("DERONCEY,MATHEW", [officer("Matthew", "DeRoncey", "R")]),
    ).toBe(undefined);
    expect(
      named("WEINSCHREIDER,JOSH", [officer("Joshua", "Weinschreider")]),
    ).toBe(undefined);
  });

  it("fits no initial and no middle name as a first name", () => {
    const stump = officer("Kenneth", "Stump", "David");
    expect(named("STUMP,DAVID", [stump])).toBe(undefined);
    expect(named("STUMP,K", [stump])).toBe(undefined);
  });

  it("is nobody for a name with no comma", () => {
    expect(named("MATTHEW JONES", [officer("Matthew", "Jones")])).toBe(
      undefined,
    );
  });

  it("is the officer whose first name has two words", () => {
    const smith = officer("Mary Ann", "Smith");
    expect(named("SMITH,MARY ANN", [smith])).toBe(smith);
    expect(named("SMITH,MARY", [smith])).toBe(undefined);
  });

  it("never names an officer whose stored first name has no letters or digits", () => {
    expect(named("JONES,MATTHEW", [officer("-", "Jones")])).toBe(undefined);
  });
});

describe("officerNamed: the middle initial decides among several", () => {
  const plain = officer("Arturo", "Torres");
  const withL = officer("Arturo", "Torres", "L");

  it('gives "TORRES,ARTURO L" to Arturo L Torres and "TORRES,ARTURO" to Arturo Torres', () => {
    expect(named("TORRES,ARTURO L", [plain, withL])).toBe(withL);
    expect(named("TORRES,ARTURO", [plain, withL])).toBe(plain);
  });

  it("fits a middle initial to a middle name written out, and the other way", () => {
    const lee = officer("Arturo", "Torres", "Lee");
    expect(named("TORRES,ARTURO L", [plain, lee])).toBe(lee);
    expect(named("TORRES,ARTURO LEE", [plain, withL])).toBe(withL);
    expect(
      named("TORRES,ARTURO LEE", [plain, officer("Arturo", "Torres", "Lou")]),
    ).toBe(undefined);
  });

  it("is nobody when two officers have no middle name", () => {
    expect(
      named("TORRES,ARTURO", [plain, officer("Arturo", "Torres"), withL]),
    ).toBe(undefined);
  });

  it("is nobody when no officer has no middle name", () => {
    expect(
      named("TORRES,ARTURO", [withL, officer("Arturo", "Torres", "M")]),
    ).toBe(undefined);
  });

  it("is nobody for a middle initial that fits nobody", () => {
    expect(named("TORRES,ARTURO X", [plain, withL])).toBe(undefined);
  });

  it("is nobody for a middle initial that fits two officers", () => {
    expect(
      named("TORRES,ARTURO L", [withL, officer("Arturo", "Torres", "Luis")]),
    ).toBe(undefined);
  });

  it("is nobody for a middle initial that conflicts with the middle name of the one officer with the first and last name", () => {
    expect(named("TORRES,ARTURO X", [withL])).toBe(undefined);
    expect(named("TORRES,ARTURO XAVIER", [withL])).toBe(undefined);
    expect(named("TORRES,ARTURO L", [withL])).toBe(withL);
    expect(named("TORRES,ARTURO LUIS", [withL])).toBe(withL);
  });

  it("is the one officer with the first and last name for a name with no middle initial, and for a middle initial when the officer has no middle name", () => {
    expect(named("TORRES,ARTURO", [withL])).toBe(withL);
    expect(named("TORRES,ARTURO X", [plain])).toBe(plain);
  });
});

describe("officerNamed: a suffix stored in the last name", () => {
  const smithJr = officer("John", "Smith Jr");
  const smith = officer("John", "Smith");

  it("reads the suffix out of a stored last name, as the shared name matching does", () => {
    expect(named("SMITH,JOHN", [smithJr, smith])).toBe(smith);
    expect(named("SMITH,JOHN JR", [smithJr, smith])).toBe(smithJr);
    expect(named("SMITH JR,JOHN", [smithJr, smith])).toBe(smithJr);
  });

  it("gives the same answers when the suffix is stored in its own field", () => {
    const stored = officer("John", "Smith", null, "Jr.");
    expect(named("SMITH,JOHN", [stored, smith])).toBe(smith);
    expect(named("SMITH,JOHN JR", [stored, smith])).toBe(stored);
  });

  it("is the one officer with the first and last name, whatever the suffix: the suffix decides only among several", () => {
    expect(named("SMITH,JOHN", [smithJr])).toBe(smithJr);
    expect(named("SMITH,JOHN JR", [smithJr])).toBe(smithJr);
    expect(named("SMITH,JOHN JR", [smith])).toBe(smith);
  });

  it("lets the middle initial decide among several officers with the same suffix", () => {
    const a = officer("John", "Smith Jr", "A");
    const b = officer("John", "Smith Jr", "B");
    expect(named("SMITH,JOHN B JR", [a, b, smith])).toBe(b);
    expect(named("SMITH,JOHN JR", [a, b, smith])).toBe(undefined);
  });

  it("gives a middle initial to the officer whose middle name it fits, not to the officer with no middle name whose suffix the name has", () => {
    const bJr = officer("John", "Smith", "B", "Jr");
    expect(named("SMITH,JOHN B", [smith, bJr])).toBe(bJr);
    expect(named("SMITH,JOHN B JR", [smith, bJr])).toBe(bJr);
    expect(named("SMITH,JOHN", [smith, bJr])).toBe(smith);
    expect(named("SMITH,JOHN JR", [smith, bJr])).toBe(bJr);
    expect(named("SMITH,JOHN X", [smith, bJr])).toBe(undefined);
  });

  it("reads a V or an I at the end of a last name the same way in the name and in the stored last name", () => {
    const smithV = officer("John", "Smith V");
    expect(named("SMITH V,JOHN", [smithV])).toBe(smithV);
    expect(named("SMITH V,JOHN", [smithV, smith])).toBe(smithV);
    expect(named("SMITH,JOHN", [smithV, smith])).toBe(smith);
    expect(named("SMITH,JOHN", [smithV])).toBe(smithV);
    const smithI = officer("John", "Smith I");
    expect(named("SMITH I,JOHN", [smithI])).toBe(smithI);
  });
});
