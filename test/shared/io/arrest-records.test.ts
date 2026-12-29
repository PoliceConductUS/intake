import { expect, test } from "vitest";
import { ARTIFACT_MODULES } from "../../../src/shared/io/artifact-modules.js";

// The arrest record kinds (import-arrest-records, design D1). Every value is
// synthetic.
const envelope = (kind: string, spec: Record<string, unknown>) => ({
  apiVersion: "policeconduct.org/intake/v1alpha1",
  kind,
  metadata: { namespace: "test", name: "records" },
  spec: { records: { one: { metadata: { name: "one" }, spec } } },
});

const kinds: [string, Record<string, unknown>][] = [
  [
    "Arrests",
    {
      agency_id: "agency",
      booking_number: "1000001",
      arrestee_name: "EXAMPLE,PERSON",
      arrestee_home_zip: "00001",
      arrest_date: "2024-01-03",
      arrest_time: "13:45",
      source_district: "A1",
      source_row_count: 2,
      report_no: "240000001",
      arr_officer_badge: "1001",
      arrest_officer_name: "SYNTHETIC,OFFICER",
      booking_date: "2024-01-03",
      booking_time: "14:10",
      assisting_officers: "SYNTHETIC,HELPER",
      transporting_officers: "SYNTHETIC,DRIVER",
      booking_officer: "2002",
    },
  ],
  [
    "ArrestIncidents",
    {
      arrest_id: "1000001",
      source_ordinal: 1,
      incident_number: "24-000002",
      arrestee_home_address: "1 EXAMPLE ST, A PLACE, TX 00001",
      arrestee_home_latitude: 32.5,
      arrestee_home_longitude: -96.5,
      residential_tract_geoid: "48113000100",
      arrest_location: "100 EXAMPLE RD",
      arrest_latitude: 32.6,
      arrest_longitude: -96.6,
      arrest_geocode_method: "address point",
      arrest_geocode_quality: "HIGH",
      police_beat_id: "A1",
      beat_status: "matched",
      income_status: "matched",
    },
  ],
  [
    "ArrestAgencyPersonnel",
    {
      arrest_id: "1000001",
      agency_personnel_id: "assignment",
      role: "arresting",
      source_officer_name: "SYNTHETIC,OFFICER",
    },
  ],
  [
    "ArrestCharges",
    {
      arrest_id: "1000001",
      charge_code: "C1",
      charge_literal: "SYNTHETIC CHARGE  ",
      charge_level: "MA",
      source_ordinal: 1,
    },
  ],
  [
    "ArrestOffenses",
    {
      arrest_id: "1000001",
      offense_code: "O1",
      description: "SYNTHETIC OFFENSE",
      source_offenses: "1",
      source_ordinal: 1,
    },
  ],
  [
    "PoliceBeats",
    {
      agency_id: "agency",
      code: "A1",
      name: "Beat A1",
      geometry: { type: "Polygon", coordinates: [] },
    },
  ],
  [
    "CensusTractHouseholdIncomes",
    {
      tract_geoid: "48113000100",
      estimate: 250000,
      margin_of_error: null,
      estimate_annotation: "250,000+",
      margin_of_error_annotation: "***",
      topcoded: true,
      vintage: "ACS2024_Current",
    },
  ],
  [
    "HouseholdIncomeBands",
    { label: "$150,000 or more", lower_limit: 150000, upper_limit: null },
  ],
];

test.each(kinds)(
  "%s has strict canonical IO that keeps every field",
  (kind, spec) => {
    const io = (
      ARTIFACT_MODULES as Record<
        string,
        { envelope: { schema: { parse(value: unknown): unknown } } } | undefined
      >
    )[kind];
    expect(io, `no canonical IO for ${kind}`).toBeDefined();
    const { schema } = io!.envelope;
    expect(schema.parse(envelope(kind, spec))).toMatchObject({
      spec: { records: { one: { spec } } },
    });
    expect(() =>
      schema.parse(envelope(kind, { ...spec, not_a_column: 1 })),
    ).toThrow();
    expect(() =>
      schema.parse({ ...envelope(kind, spec), kind: "Wrong" }),
    ).toThrow();
  },
);

test("a charge keeps the whitespace of its source text", () => {
  const { schema } = (
    ARTIFACT_MODULES as unknown as Record<
      string,
      { envelope: { schema: { parse(value: unknown): unknown } } }
    >
  ).ArrestCharges!.envelope;
  expect(
    schema.parse(
      envelope("ArrestCharges", {
        arrest_id: "1000001",
        charge_code: "",
        charge_literal: "  PADDED  ",
        charge_level: "",
        source_ordinal: 2,
      }),
    ),
  ).toMatchObject({
    spec: {
      records: {
        one: {
          spec: {
            charge_code: "",
            charge_literal: "  PADDED  ",
            charge_level: "",
          },
        },
      },
    },
  });
});

test("an arrest holds no incident number, home address or arrest location; an incident may hold none", () => {
  const modules = ARTIFACT_MODULES as unknown as Record<
    string,
    { envelope: { schema: { parse(value: unknown): unknown } } }
  >;
  const arrest = {
    agency_id: "agency",
    booking_number: "1000001",
    arrest_date: "2024-01-03",
    source_row_count: 2,
  };
  for (const field of [
    "incident_numbers",
    "arrestee_home_address",
    "arrest_location",
    "police_beat_id",
  ])
    expect(() =>
      modules.Arrests!.envelope.schema.parse(
        envelope("Arrests", { ...arrest, [field]: null }),
      ),
    ).toThrow();
  const incident = {
    arrest_id: "1000001",
    source_ordinal: 2,
    incident_number: null,
    arrestee_home_address: null,
    arrest_location: null,
    beat_status: "missing_arrest_location",
    income_status: "missing_residential_address",
  };
  expect(
    modules.ArrestIncidents!.envelope.schema.parse(
      envelope("ArrestIncidents", incident),
    ),
  ).toMatchObject({ spec: { records: { one: { spec: incident } } } });
});
