import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  enrichBookings,
  enrichRows,
  parseAcsIncome,
  type GeographyEvidence,
} from "../../../../../sources/gov/irvingtx/arrests/enrichment.js";
const header = [
  "NAME",
  "B19013_001E",
  "B19013_001M",
  "B19013_001EA",
  "B19013_001MA",
  "state",
  "county",
  "tract",
];
const homeId = createHash("sha256")
  .update("10 HOME ST, TEST, TX")
  .digest("hex")
  .slice(0, 24);
function evidence(): GeographyEvidence {
  return {
    addressTracts: {
      [homeId]: {
        status: "matched",
        quality: "Exact",
        geoid: "48113000100",
      },
    },
    addressPoints: { [homeId]: { latitude: 32.5, longitude: -96.5 } },
    acsRows: [
      [header, ["Tract", "54321", "1234", null, null, "48", "113", "000100"]],
    ],
    beatGeojson: {
      type: "FeatureCollection",
      features: [
        {
          properties: { Code: "54", BattalionC: "PD2" },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [2, 0],
                [2, 2],
                [0, 2],
                [0, 0],
              ],
            ],
          },
        },
      ],
    },
    arrestLocationRows: [
      {
        "arrest location": "ARREST SITE",
        Latitude: "1",
        Longitude: "1",
        Geocode_Method: "official exact address",
        Geocode_Quality: "HIGH",
      },
    ],
  };
}
const row = {
  Booking_No: "one",
  Booking_Address: "10 HOME ST, TEST, TX",
  "arrest location": "ARREST SITE",
  District: "unrelated",
};
describe("private source geographic enrichment", () => {
  it("classifies patrol polygons independently of the enclosing OTHER coverage class", () => {
    const e = evidence();
    e.beatGeojson.features.push({
      properties: { Code: "9999", BattalionC: "OTHER" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-1, -1],
            [3, -1],
            [3, 3],
            [-1, 3],
            [-1, -1],
          ],
        ],
      },
    });
    expect(enrichBookings([row], e).one).toMatchObject({
      beat: "54",
      beatStatus: "matched",
    });
  });
  it("does not assign a beat inside a polygon hole and supports MultiPolygon parts", () => {
    const e = evidence();
    e.beatGeojson.features[0]!.geometry = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [2, 0],
          [2, 2],
          [0, 2],
          [0, 0],
        ],
        [
          [0.5, 0.5],
          [1.5, 0.5],
          [1.5, 1.5],
          [0.5, 1.5],
          [0.5, 0.5],
        ],
      ],
    };
    expect(enrichBookings([row], e).one?.beatStatus).toBe(
      "outside_polygon_coverage",
    );
    e.beatGeojson.features[0]!.geometry = {
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [3, 3],
            [4, 3],
            [4, 4],
            [3, 4],
            [3, 3],
          ],
        ],
        [
          [
            [0, 0],
            [2, 0],
            [2, 2],
            [0, 2],
            [0, 0],
          ],
        ],
      ],
    };
    expect(enrichBookings([row], e).one?.beat).toBe("54");
  });
  it("rejects malformed reliable coordinates and missing provenance", () => {
    const e = evidence();
    e.arrestLocationRows[0]!.Latitude = "";
    expect(() => enrichBookings([row], e)).toThrow(/Invalid reliable/);
    e.arrestLocationRows[0]!.Latitude = "1";
    e.arrestLocationRows[0]!.Geocode_Method = "";
    expect(() => enrichBookings([row], e)).toThrow(/Invalid reliable/);
  });

  it("joins exact arrest evidence for beat and residential evidence for exact income", () => {
    expect(enrichBookings([row, row], evidence())).toEqual({
      one: {
        beat: "54",
        beatStatus: "matched",
        incomeTract: "48113000100",
        income: {
          estimate: 54321,
          marginOfError: 1234,
          annotation: null,
          marginOfErrorAnnotation: null,
          topcoded: false,
        },
        incomeStatus: "matched",
        arrestGeocode: {
          latitude: 1,
          longitude: 1,
          method: "official exact address",
          quality: "HIGH",
        },
        homePoint: { latitude: 32.5, longitude: -96.5 },
      },
    });
  });
  it("keeps the audit's point, method and quality as the audit records them, also when the point gives no beat", () => {
    const low = evidence();
    low.arrestLocationRows[0]!.Geocode_Quality = "LOW";
    expect(enrichBookings([row], low).one?.arrestGeocode).toEqual({
      latitude: 1,
      longitude: 1,
      method: "official exact address",
      quality: "LOW",
    });
    const unmatched = evidence();
    Object.assign(unmatched.arrestLocationRows[0]!, {
      Latitude: "",
      Longitude: "",
      Geocode_Quality: "UNMATCHED",
    });
    expect(enrichBookings([row], unmatched).one?.arrestGeocode).toEqual({
      latitude: null,
      longitude: null,
      method: "official exact address",
      quality: "UNMATCHED",
    });
    const notANumber = evidence();
    Object.assign(notANumber.arrestLocationRows[0]!, {
      Latitude: "north",
      Geocode_Quality: "LOW",
    });
    expect(() => enrichBookings([row], notANumber)).toThrow(
      "Invalid arrest geocode coordinate",
    );
  });
  it("has no arrest point without exactly one audit row, and no home point without a matched address", () => {
    const none = evidence();
    none.arrestLocationRows = [];
    Object.values(none.addressTracts)[0]!.status = "geocoder_no_match";
    expect(enrichBookings([row], none).one).toMatchObject({
      arrestGeocode: null,
      homePoint: null,
    });
    const two = evidence();
    two.arrestLocationRows.push({ ...two.arrestLocationRows[0]! });
    expect(enrichBookings([row], two).one?.arrestGeocode).toBeNull();
  });
  it("throws when a matched home address has no Census point", () => {
    const e = evidence();
    e.addressPoints = {};
    expect(() => enrichBookings([row], e)).toThrow(
      "Matched residential address lacks a Census point",
    );
  });
  it("retains conflicting observed residences and arrest sites without choosing row order", () => {
    const rows = [
      row,
      {
        ...row,
        Booking_Address: "OTHER HOME",
        "arrest location": "OTHER ARREST",
      },
    ];
    expect(enrichBookings(rows, evidence()).one).toMatchObject({
      beat: null,
      beatStatus: "conflicting_arrest_locations",
      income: null,
      incomeTract: null,
      incomeStatus: "conflicting_residential_addresses",
    });
    expect(enrichBookings([...rows].reverse(), evidence())).toEqual(
      enrichBookings(rows, evidence()),
    );
  });
  it("places each row of a booking from its own arrest location and home address, in source order", () => {
    const e = evidence();
    const otherHomeId = createHash("sha256")
      .update("20 OTHER ST, TEST, TX")
      .digest("hex")
      .slice(0, 24);
    e.addressTracts[otherHomeId] = {
      status: "matched",
      quality: "Exact",
      geoid: "48113000200",
    };
    e.addressPoints[otherHomeId] = { latitude: 32.7, longitude: -96.7 };
    e.beatGeojson.features.push({
      properties: { Code: "55", BattalionC: "PD2" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [10, 10],
            [12, 10],
            [12, 12],
            [10, 12],
            [10, 10],
          ],
        ],
      },
    });
    e.arrestLocationRows.push({
      "arrest location": "OTHER ARREST",
      Latitude: "11",
      Longitude: "11",
      Geocode_Method: "official exact address",
      Geocode_Quality: "HIGH",
    });
    const rows = [
      row,
      {
        ...row,
        Booking_Address: "20 OTHER ST, TEST, TX",
        "arrest location": "OTHER ARREST",
      },
      { ...row, Booking_Address: "NULL", "arrest location": "" },
    ];
    expect(enrichRows(rows, e)).toMatchObject([
      {
        beat: "54",
        beatStatus: "matched",
        incomeTract: "48113000100",
        incomeStatus: "matched",
        arrestGeocode: { latitude: 1, longitude: 1 },
        homePoint: { latitude: 32.5, longitude: -96.5 },
      },
      {
        beat: "55",
        beatStatus: "matched",
        incomeTract: "48113000200",
        incomeStatus: "missing_acs_tract",
        arrestGeocode: { latitude: 11, longitude: 11 },
        homePoint: { latitude: 32.7, longitude: -96.7 },
      },
      {
        beat: null,
        beatStatus: "missing_arrest_location",
        incomeTract: null,
        incomeStatus: "missing_residential_address",
        arrestGeocode: null,
        homePoint: null,
      },
    ]);
  });
  it.each(["LOW", "UNMATCHED", "UNUSABLE"])(
    "does not turn %s coordinate evidence into beat",
    (quality) => {
      const e = evidence();
      e.arrestLocationRows[0]!.Geocode_Quality = quality;
      expect(enrichBookings([row], e).one).toMatchObject({
        beat: null,
        beatStatus: "unreliable_geocode",
      });
    },
  );
  it("never treats District or a home address as an arrest beat", () => {
    expect(
      enrichBookings([{ ...row, "arrest location": "" }], evidence()).one,
    ).toMatchObject({
      beat: null,
      beatStatus: "missing_arrest_location",
      incomeStatus: "matched",
    });
  });
  it("keeps boundary and overlapping polygon matches ambiguous", () => {
    const e = evidence();
    e.arrestLocationRows[0]!.Longitude = "0";
    expect(enrichBookings([row], e).one).toMatchObject({
      beat: null,
      beatStatus: "ambiguous_polygon_match",
    });
    e.arrestLocationRows[0]!.Longitude = "1";
    e.beatGeojson.features.push({
      ...e.beatGeojson.features[0]!,
      properties: { Code: "53", BattalionC: "PD2" },
    });
    expect(enrichBookings([row], e).one?.beatStatus).toBe(
      "ambiguous_polygon_match",
    );
  });
  it("distinguishes official outside-city and OTHER shapes from patrol beats", () => {
    const e = evidence();
    e.beatGeojson.features[0]!.properties = {
      Code: "9901",
      BattalionC: "FB",
    };
    expect(enrichBookings([row], e).one).toMatchObject({
      beat: null,
      beatStatus: "outside_irving",
    });
    e.beatGeojson.features[0]!.properties = {
      Code: "9999",
      BattalionC: "OTHER",
    };
    expect(enrichBookings([row], e).one?.beatStatus).toBe("other_polygon");
  });
  it("preserves missing and rejected home evidence as statuses", () => {
    const e = evidence();
    Object.values(e.addressTracts)[0]!.status = "geocoder_state_mismatch";
    expect(enrichBookings([row], e).one?.incomeStatus).toBe(
      "geocoder_state_mismatch",
    );
    expect(
      enrichBookings([{ ...row, Booking_Address: "NULL" }], e).one
        ?.incomeStatus,
    ).toBe("missing_residential_address");
  });
  it("does not treat a lower-case null address as blank", () => {
    expect(
      enrichBookings([{ ...row, Booking_Address: "null" }], evidence()).one
        ?.incomeStatus,
    ).toBe("missing_residential_geocode_evidence");
  });
  it("retains raw ACS annotations, negative sentinels and topcoded lower bounds", () => {
    const d = parseAcsIncome([
      [
        header,
        [
          "Tract",
          "250001",
          "-555555555",
          "250,000+",
          "*****",
          "48",
          "113",
          "000100",
        ],
        [
          "Unavailable",
          "-666666666",
          "-222222222",
          null,
          "**",
          "48",
          "113",
          "000200",
        ],
      ],
    ]);
    expect(d).toEqual({
      "48113000100": {
        estimate: 250000,
        marginOfError: null,
        annotation: "250,000+",
        marginOfErrorAnnotation: "*****",
        topcoded: true,
      },
      "48113000200": {
        estimate: null,
        marginOfError: null,
        annotation: null,
        marginOfErrorAnnotation: "**",
        topcoded: false,
      },
    });
  });
  it("rejects conflicting ACS rows and invalid geocoder evidence rather than guessing", () => {
    const e = evidence();
    e.acsRows.push([
      header,
      ["Tract", "1", "1", null, null, "48", "113", "000100"],
    ]);
    expect(() => enrichBookings([row], e)).toThrow(/Conflicting ACS/);
    const pending = evidence();
    Object.values(pending.addressTracts)[0]!.status = "pending";
    expect(() => enrichBookings([row], pending)).toThrow(/pending/);
  });
});
