import { describe, it, expect } from "vitest";
import {
  expandAgencyAbbreviations,
  lowerCaseEmail,
  nameCase,
  titleCase,
} from "../../../src/cli/import/artifacts/case-normalization.js";

describe("titleCase", () => {
  it.each([
    ["SMITHVILLE POLICE DEPT.", "Smithville Police Dept."],
    ["TEXAS DEPARTMENT OF PUBLIC SAFETY", "Texas Department of Public Safety"],
    ["FORT WORTH", "Fort Worth"],
    ["SMITHVILLE", "Smithville"],
    // Acronyms: curated set stays upper, wrapping punctuation preserved.
    ["(FBI)", "(FBI)"],
    ["ATF", "ATF"],
    ["U.S. MARSHALS SERVICE", "U.S. Marshals Service"],
    ["DPS", "DPS"],
    // Addresses: dotted initials + ordinal suffixes.
    ["105 N.W. 4TH STREET", "105 N.W. 4th Street"],
    ["1ST AVENUE", "1st Avenue"],
    ["203 2ND ST.", "203 2nd St."],
    ["3RD AND MAIN", "3rd and Main"],
    // Addresses: two-letter compass directions stay upper.
    ["99 New York Avenue, NE", "99 New York Avenue, NE"],
    ["1300 PENNSYLVANIA AVENUE, NW", "1300 Pennsylvania Avenue, NW"],
    ["100 MAIN ST SE", "100 Main St SE"],
    ["20 OAK RD. SW", "20 Oak Rd. SW"],
  ])("cases %j -> %j", (input, expected) => {
    expect(titleCase(input)).toBe(expected);
  });

  it("lowercases small connectives except as the first word", () => {
    expect(titleCase("OF COUNSEL")).toBe("Of Counsel");
    expect(titleCase("BOARD OF THE CITY")).toBe("Board of the City");
  });

  it("returns empty string for empty/whitespace input", () => {
    expect(titleCase("")).toBe("");
    expect(titleCase("   ")).toBe("");
  });

  it("is idempotent (already-proper input unchanged)", () => {
    for (const value of [
      "Smithville Police Dept.",
      "Texas Department of Public Safety",
      "U.S. Marshals Service",
      "105 N.W. 4th Street",
      "99 New York Avenue, NE",
      "(FBI)",
    ]) {
      expect(titleCase(value)).toBe(value);
    }
  });
});

describe("nameCase", () => {
  // Expected values are the ACTUAL outputs observed from the `namecase` library
  // (person-name casing is delegated to it, not reimplemented here).
  it.each([
    ["JAMES", "James"],
    ["WALTMON", "Waltmon"],
    ["MCDONALD", "McDonald"],
    ["O'BRIEN", "O'Brien"],
    ["D'ANGELO", "D'Angelo"],
    ["JEAN-PIERRE", "Jean-Pierre"],
    // Roman-numeral suffix stays upper.
    ["III", "III"],
    // Single-letter initial.
    ["D", "D"],
    ["ELI L. NUSBAUM", "Eli L. Nusbaum"],
  ])("cases %j -> %j", (input, expected) => {
    expect(nameCase(input)).toBe(expected);
  });

  it("returns empty string for empty/whitespace input", () => {
    expect(nameCase("")).toBe("");
    expect(nameCase("   ")).toBe("");
  });

  it("is idempotent (feeding proper output back is stable)", () => {
    for (const input of [
      "JAMES",
      "MCDONALD",
      "O'BRIEN",
      "JEAN-PIERRE",
      "III",
      "D",
      "ELI L. NUSBAUM",
    ]) {
      const once = nameCase(input);
      expect(nameCase(once)).toBe(once);
    }
  });
});

describe("lowerCaseEmail", () => {
  it("trims and lowercases", () => {
    expect(lowerCaseEmail("DRepka@CI.Smithville.TX.US")).toBe(
      "drepka@ci.smithville.tx.us",
    );
    expect(lowerCaseEmail("  Contact@Example.COM  ")).toBe(
      "contact@example.com",
    );
  });

  it("returns empty string for empty input", () => {
    expect(lowerCaseEmail("")).toBe("");
  });

  it("is idempotent", () => {
    const once = lowerCaseEmail("DRepka@CI.Smithville.TX.US");
    expect(lowerCaseEmail(once)).toBe(once);
  });
});

describe("expandAgencyAbbreviations", () => {
  it.each([
    // Word table (design.md decision 1)
    ["Harris Co. Const. PCT. 4", "Harris County Constable Precinct 4"],
    ["Bexar Co. Const. Pct. 3", "Bexar County Constable Precinct 3"],
    [
      "Cameron Co. Dist. Atty.'s Office",
      "Cameron County District Attorney's Office",
    ],
    ["Anderson Co. Att. Office", "Anderson County Attorney Office"],
    [
      "St. Edwards Univ. Police Department",
      "St. Edwards University Police Department",
    ],
    ["Texas Dept. of Public Safety", "Texas Department of Public Safety"],
    ["Palestine Police Dept.", "Palestine Police Department"],
    ["Lubbock Mun. Court", "Lubbock Municipal Court"],
    [
      "Fort Bend Co. Munic. Utility Dist. 2",
      "Fort Bend County Municipal Utility District 2",
    ],
    ["Office of Inv.", "Office of Investigation"],
    ["Crim. Invest. Division", "Criminal Investigation Division"],
    ["Brazos Valley Reg. Center", "Brazos Valley Regional Center"],
    [
      "Dallas Fort Worth Intl. Airport",
      "Dallas Fort Worth International Airport",
    ],
    ["Lower Colorado River Auth.", "Lower Colorado River Authority"],
    ["Harris Co. Util. Dist.", "Harris County Utility District"],
    ["Special Inv. Div.", "Special Investigation Division"],
    ["Dept. of Corr.", "Department of Corrections"],
    ["Mt. Pleasant Police Department", "Mount Pleasant Police Department"],
    ["Water Cont. Dist.", "Water Control District"],
    ["Juvenile Deten. Center", "Juvenile Detention Center"],
    ["Gulf Coast Ed. Consortium", "Gulf Coast Education Consortium"],
    ["DPS, Alcohol & Gambling Enf.", "DPS, Alcohol & Gambling Enforcement"],
    ["Hosp. Dist. Police", "Hospital District Police"],
    ["Fire Marshal's Off.", "Fire Marshal's Office"],
    ["Fresh Water Supp. Dist. 1", "Fresh Water Supply District 1"],
    ["The Univ. of Tex. Pan American", "The University of Texas Pan American"],
    ["Volun. Fire Department", "Volunteer Fire Department"],
    ["HARRIS CO. CONST. PCT. 4", "HARRIS County Constable Precinct 4"],
    // Context rules (design.md decision 2)
    [
      "Mclennan Comm. College Police Department",
      "Mclennan Community College Police Department",
    ],
    [
      "Milam Co. Comm. Supv. & Corr.",
      "Milam County Community Supervision & Corrections",
    ],
    ["Milam Co. Comm. Supervision", "Milam County Community Supervision"],
    ["Southwest Reg. Comm. Center", "Southwest Regional Communications Center"],
    ["Texas Comm. on Jail Standards", "Texas Commission on Jail Standards"],
    ["Academy of Career & Tech. S.D.", "Academy of Career & Technical S.D."],
    ["San Antonio Tech. Academy", "San Antonio Technology Academy"],
    [
      "154TH JUDICIAL DISTRICT CSCD",
      "154TH JUDICIAL DISTRICT Community Supervision and Corrections Department",
    ],
    // Left as written (design.md decision 3)
    ["Lubbock Co. Water Dist. No. 1", "Lubbock County Water District No. 1"],
    ["St. Paul Police Department", "St. Paul Police Department"],
    ["Example Security Inc.", "Example Security Inc."],
    ["Frisco I.S.D. Police Department", "Frisco I.S.D. Police Department"],
    ["U.S. Marshals Service", "U.S. Marshals Service"],
    ["Comm. Office", "Comm. Office"],
    ["Tech. Services", "Tech. Services"],
    ["Cobb Constable Distillery", "Cobb Constable Distillery"],
  ])("%s → %s", (input, expected) => {
    expect(expandAgencyAbbreviations(input)).toBe(expected);
  });

  it("is idempotent", () => {
    const once = expandAgencyAbbreviations("Harris Co. Const. PCT. 4");
    expect(expandAgencyAbbreviations(once)).toBe(once);
  });
});
