import { describe, it, expect } from "vitest";
import {
  clean,
  normalizeWorkbook,
  buildProfile,
  parseNormalizedArrest,
} from "../../../../../sources/gov/irvingtx/arrests/arrest.js";
import {
  enrichBookings,
  enrichRows,
} from "../../../../../sources/gov/irvingtx/arrests/enrichment.js";
// Every value is synthetic.
const row = {
  Report_No: "200000001",
  Arrest_Date: "2020-01-01",
  Arrest_Time: "00:17:00",
  Arr_Officer_Badge: "1001",
  Arrest_Officer_Name: "JONES,MATTHEW",
  Booking_No: "1",
  Booking_Name: "EXAMPLE,PERSON",
  Booking_Address: "1 EXAMPLE ST, A PLACE, TX 00001",
  "incident number": "200000011",
  "booking date": "2020-01-01",
  "booking time": "01:05:00",
  "arrest location": "100 EXAMPLE RD",
  District: "3",
  "assisting officers": "NULL",
  "transporting officers": "SYNTHETIC,DRIVER #3003",
  "booking officer": "2002",
};
const charge = {
  Booking_No: "1",
  Charge: "A",
  Charge_Literal: "THEFT",
  Level: "MC",
};
const enrichment = {
  "1": {
    beat: "12",
    beatStatus: "matched",
    incomeTract: "123",
    income: {
      estimate: 50000,
      marginOfError: 1000,
      annotation: null,
      marginOfErrorAnnotation: null,
      topcoded: false,
    },
    incomeStatus: "matched",
    arrestGeocode: null,
    homePoint: null,
  },
};
// One enrichment for each row, each the booking's own.
const forRows = (count: number) =>
  Array.from({ length: count }, () => enrichment["1"]);
describe("complete booking normalization and aggregation", () => {
  it("counts repeated booking rows once and preserves all charge rows and distinct tuples", () => {
    const { arrests, audit } = normalizeWorkbook(
      [row, row],
      [
        charge,
        charge,
        { ...charge, Charge_Literal: "OTHER", Level: "MB" },
        { ...charge, Booking_No: "orphan" },
      ],
      [],
      enrichment,
      forRows(2),
    );
    expect(arrests).toHaveLength(1);
    expect(arrests[0]?.charges).toHaveLength(3);
    expect(audit).toMatchObject({ sourceArrestRows: 2, orphanChargeRows: 1 });
    const profile = buildProfile(arrests);
    expect(profile.coverage).toMatchObject({
      totalArrests: 1,
      sourceArrestRows: 2,
      chargeRows: 3,
      distinctChargeRecords: 2,
    });
    expect(profile.breakdowns.charge_rows_by_offense).toEqual({
      THEFT: 2,
      OTHER: 1,
    });
    expect(profile.breakdowns.distinct_charge_records_by_offense).toEqual({
      THEFT: 1,
      OTHER: 1,
    });
    expect(profile.breakdowns.arrests_by_offense).toEqual({
      THEFT: 1,
      OTHER: 1,
    });
    expect(profile.breakdowns.cells).toMatchObject([
      {
        month: "2020-01",
        beat: "12",
        incomeTract: "123",
        arrests: 1,
        chargeRows: 3,
        distinctChargeRecords: 2,
      },
    ]);
    expect(JSON.stringify(profile)).not.toContain("bookingNo");
    expect(JSON.stringify(profile)).not.toContain("MATTHEW");
  });
  it("retains missing joins and offense multiplicity without invented charges", () => {
    const result = normalizeWorkbook(
      [row, { ...row, Booking_No: "2" }],
      [],
      [{ Booking_No: "1", Offense: "X", Description: "THEFT", Offenses: "1" }],
      { ...enrichment, "2": enrichment["1"] },
      forRows(2),
    );
    expect(result.arrests[1]?.charges).toEqual([]);
    expect(buildProfile(result.arrests).coverage).toMatchObject({
      totalArrests: 2,
      arrestsWithLinkedCharges: 0,
      offenseRows: 1,
      arrestsWithLinkedOffenses: 1,
    });
  });
  it("rejects incomplete charge and offense source contracts", () => {
    expect(() =>
      normalizeWorkbook(
        [row],
        [{ Booking_No: "1", Charge: "A" }],
        [],
        enrichment,
        forRows(1),
      ),
    ).toThrow();
    expect(() =>
      normalizeWorkbook(
        [row],
        [],
        [{ Booking_No: "1", Offense: "X" }],
        enrichment,
        forRows(1),
      ),
    ).toThrow();
  });
  it("requires explicit enrichment for every booking", () => {
    expect(() => normalizeWorkbook([row], [], [], {}, forRows(1))).toThrow(
      "Missing booking enrichment",
    );
    expect(() => normalizeWorkbook([row], [], [], enrichment, [])).toThrow(
      "Missing row enrichment",
    );
  });
  it("rejects conflicting booking dimensions and the old first-charge shape", () => {
    expect(() =>
      normalizeWorkbook(
        [row, { ...row, District: "4" }],
        [],
        [],
        enrichment,
        forRows(2),
      ),
    ).toThrow(/conflicting/);
    expect(() =>
      parseNormalizedArrest({
        officerNames: [],
        offense: "THEFT",
        chargeLevel: "MC",
      }),
    ).toThrow();
  });
  it("keeps the four officers of a booking: the arresting badge and name, the assisting and transporting name and badge, and the booking badge", () => {
    const { arrests } = normalizeWorkbook(
      [
        {
          ...row,
          Arr_Officer_Badge: "1105",
          Arrest_Officer_Name: "JONES,MATTHEW",
          "assisting officers": "PATTERSON,KENNETH #1167",
          "transporting officers": "MALONE, KARLI #1277",
          "booking officer": "C1245",
        },
        // The officers are the first row's; every row of a booking has them.
        {
          ...row,
          Arr_Officer_Badge: "1105",
          Arrest_Officer_Name: "JONES,MATTHEW",
          "assisting officers": "PATTERSON,KENNETH #1167",
          "transporting officers": "MALONE, KARLI #1277",
          "booking officer": "C1245",
        },
      ],
      [],
      [],
      enrichment,
      forRows(2),
    );
    expect(arrests[0]?.officers).toEqual({
      arresting: {
        badge: "1105",
        name: "JONES,MATTHEW",
        tcolePublicGuid: null,
      },
      assisting: {
        badge: "1167",
        name: "PATTERSON,KENNETH",
        tcolePublicGuid: null,
      },
      transporting: {
        badge: "1277",
        name: "MALONE, KARLI",
        tcolePublicGuid: null,
      },
      booking: { badge: "C1245", name: null, tcolePublicGuid: null },
    });
  });
  it("reads the badge after the last # and the name before it", () => {
    const { arrests } = normalizeWorkbook(
      [
        {
          ...row,
          "assisting officers": "ATF-JENTRY YOST #5758 #X",
          "transporting officers": "NULL",
        },
      ],
      [],
      [],
      enrichment,
      forRows(1),
    );
    expect(arrests[0]?.officers.assisting).toEqual({
      badge: "X",
      name: "ATF-JENTRY YOST #5758",
      tcolePublicGuid: null,
    });
    expect(arrests[0]?.officers.transporting).toBeNull();
  });
  it("has no officer for a role with a blank cell, and no arresting officer with no badge and no name", () => {
    const { arrests } = normalizeWorkbook(
      [
        {
          ...row,
          Arr_Officer_Badge: "NULL",
          Arrest_Officer_Name: " ",
          "assisting officers": "",
          "transporting officers": "NULL",
          "booking officer": "NULL",
        },
        { ...row, Booking_No: "2", Arrest_Officer_Name: "NULL" },
      ],
      [],
      [],
      { ...enrichment, "2": enrichment["1"] },
      forRows(2),
    );
    expect(arrests[0]?.officers).toEqual({
      arresting: null,
      assisting: null,
      transporting: null,
      booking: null,
    });
    // An arresting officer with a badge and no name.
    expect(arrests[1]?.officers.arresting).toEqual({
      badge: "1001",
      name: null,
      tcolePublicGuid: null,
    });
  });
  it.each(["assisting officers", "transporting officers"] as const)(
    "stops on a %s cell with no #, naming the row",
    (column) => {
      expect(() =>
        normalizeWorkbook(
          [row, { ...row, Booking_No: "2", [column]: "SYNTHETIC,DRIVER 3003" }],
          [],
          [],
          { ...enrichment, "2": enrichment["1"] },
          forRows(2),
        ),
      ).toThrow(
        `gov/irvingtx/arrests: Arrest Data row 3 has a "${column}" cell with no "#": "SYNTHETIC,DRIVER 3003"`,
      );
    },
  );
  it("rejects an older normalized booking, which has officerNames and no officers", () => {
    const { arrests } = normalizeWorkbook(
      [row],
      [],
      [],
      enrichment,
      forRows(1),
    );
    const { officers: _officers, ...older } = arrests[0]!;
    expect(() => parseNormalizedArrest(arrests[0])).not.toThrow();
    expect(() =>
      parseNormalizedArrest({ ...older, officerNames: ["MATTHEW JONES"] }),
    ).toThrow();
    expect(() =>
      parseNormalizedArrest({ ...arrests[0], officerNames: ["MATTHEW JONES"] }),
    ).toThrow();
    expect(() => parseNormalizedArrest(older)).toThrow();
  });
  it("keeps every distinct value of each Arrest Data field, in source order", () => {
    const { arrests } = normalizeWorkbook(
      [
        row,
        {
          ...row,
          Booking_Address: "2 OTHER ST, A PLACE, TX 00001",
          "incident number": "200000012",
        },
        { ...row, "incident number": "NULL" },
        { ...row, "incident number": "200000011" },
      ],
      [],
      [],
      enrichment,
      forRows(4),
    );
    expect(arrests[0]?.sourceRowCount).toBe(4);
    expect(arrests[0]?.fieldValues).toEqual({
      Report_No: ["200000001"],
      Arrest_Date: ["2020-01-01"],
      Arrest_Time: ["00:17:00"],
      Arr_Officer_Badge: ["1001"],
      Arrest_Officer_Name: ["JONES,MATTHEW"],
      Booking_Name: ["EXAMPLE,PERSON"],
      Booking_Address: [
        "1 EXAMPLE ST, A PLACE, TX 00001",
        "2 OTHER ST, A PLACE, TX 00001",
      ],
      "incident number": ["200000011", "200000012", ""],
      "booking date": ["2020-01-01"],
      "booking time": ["01:05:00"],
      "arrest location": ["100 EXAMPLE RD"],
      District: ["3"],
      "assisting officers": [""],
      "transporting officers": ["SYNTHETIC,DRIVER #3003"],
      "booking officer": ["2002"],
    });
  });
  it("keeps each Arrest Data row of a booking as an incident with its own number, address, location and enrichment, in source order", () => {
    const other = {
      ...enrichment["1"],
      beat: "34",
      incomeTract: "456",
      income: null,
      incomeStatus: "missing_acs_tract",
    };
    const none = {
      ...enrichment["1"],
      beat: null,
      beatStatus: "missing_arrest_location",
    };
    const { arrests } = normalizeWorkbook(
      [
        row,
        {
          ...row,
          Booking_Address: "2 OTHER ST, A PLACE, TX 00001",
          "incident number": "200000012",
          "arrest location": "EXAMPLE RD/OTHER RD",
        },
        { ...row, "incident number": "NULL", "arrest location": " " },
      ],
      [],
      [],
      enrichment,
      [enrichment["1"], other, none],
    );
    expect(arrests).toHaveLength(1);
    expect(arrests[0]?.incidents).toEqual([
      {
        incidentNumber: "200000011",
        bookingAddress: "1 EXAMPLE ST, A PLACE, TX 00001",
        arrestLocation: "100 EXAMPLE RD",
        enrichment: enrichment["1"],
      },
      {
        incidentNumber: "200000012",
        bookingAddress: "2 OTHER ST, A PLACE, TX 00001",
        arrestLocation: "EXAMPLE RD/OTHER RD",
        enrichment: other,
      },
      {
        incidentNumber: "",
        bookingAddress: "1 EXAMPLE ST, A PLACE, TX 00001",
        arrestLocation: "",
        enrichment: none,
      },
    ]);
  });
  it("rejects an Arrest Data row that lacks a source field", () => {
    const { Booking_Name: _dropped, ...withoutName } = row;
    expect(() =>
      normalizeWorkbook([withoutName], [], [], enrichment, forRows(1)),
    ).toThrow();
  });
  it("treats only the exact text NULL as blank, after trimming", () => {
    expect(clean(" NULL ")).toBe("");
    expect(clean(undefined)).toBe("");
    expect(clean(" 12 MAIN ST ")).toBe("12 MAIN ST");
    expect(clean("null")).toBe("null");
    expect(clean("Null")).toBe("Null");
  });
  it("keys a padded Booking_No the same way in enrichment and normalization", () => {
    const padded = { ...row, Booking_No: " 1 " };
    const blank = [
      { ...padded, Booking_Address: "NULL", "arrest location": "NULL" },
    ];
    const noEvidence = {
      addressTracts: {},
      addressPoints: {},
      acsRows: [],
      arrestLocationRows: [],
      beatGeojson: { type: "FeatureCollection" as const, features: [] },
    };
    const { arrests } = normalizeWorkbook(
      [padded],
      [{ ...charge, Booking_No: "1 " }],
      [],
      enrichBookings(blank, noEvidence),
      enrichRows(blank, noEvidence),
    );
    expect(arrests.map((arrest) => arrest.bookingNo)).toEqual(["1"]);
    expect(arrests[0]!.charges).toHaveLength(1);
  });
  it("throws for a charge row whose Booking_No is NULL", () => {
    expect(() =>
      normalizeWorkbook(
        [row],
        [{ ...charge, Booking_No: "NULL" }],
        [],
        enrichment,
        forRows(1),
      ),
    ).toThrow("gov/irvingtx/arrests: Charges row 2 has no Booking_No");
  });
});
