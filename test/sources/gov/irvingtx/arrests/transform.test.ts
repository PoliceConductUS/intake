import { personnelResolver } from "../../../personnel-resolver.js";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import { ArrestProfiles } from "../../../../../src/shared/io/index.js";
import { ARTIFACT_MODULES } from "../../../../../src/shared/io/artifact-modules.js";
import { transform } from "../../../../../sources/gov/irvingtx/arrests/transform.js";
import type { NormalizedArrest } from "../../../../../sources/gov/irvingtx/arrests/arrest.js";
import type {
  TransformDataContext,
  SourceManifest,
} from "../../../../../src/cli/transform/source-transform.js";
import { brokenAnswerCounts, brokenAnswers } from "../../../broken-answers.js";

const boundaries = [
  {
    code: "1",
    name: "1",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    },
  },
];
const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});

// Roster knows Matthew Jones and Brendon Fowler at Irving PD; anyone else is
// unresolved (resolve-or-fail).
const data: TransformDataContext = {
  async resolveAgency({ agencyName }) {
    return agencyName === "Irving Police Department"
      ? { agencyId: "irving" }
      : null;
  },
  resolvePersonnel: personnelResolver(
    ({ record, agencyIds, text, recordDate }) => {
      expect(recordDate).toBeNull();
      expect(record).toBe("irving");
      if (agencyIds.join() !== "irving") return undefined;
      return {
        "MATTHEW JONES": "ap-jones",
        "M JONES": "ap-jones",
        "BRENDON FOWLER": "ap-fowler",
      }[text];
    },
  ),
};

// Every value is synthetic. Date and time cells are as the workbook gives them.
function fields(
  overrides: Partial<NormalizedArrest["fieldValues"]> = {},
): NormalizedArrest["fieldValues"] {
  return {
    Report_No: ["200000001"],
    Arrest_Date: ["2020-01-01T00:00:00.000Z"],
    Arrest_Time: ["1899-12-30T13:45:00.000Z"],
    Arr_Officer_Badge: ["1001"],
    Arrest_Officer_Name: ["JONES,MATTHEW"],
    Booking_Name: ["EXAMPLE,PERSON"],
    Booking_Address: ["1 EXAMPLE ST, A PLACE, TX 00001"],
    "incident number": ["200000011"],
    "booking date": ["2020-01-02T00:00:00.000Z"],
    "booking time": ["1899-12-30T00:05:00.000Z"],
    "arrest location": ["100 EXAMPLE RD"],
    District: ["3"],
    "assisting officers": [""],
    "transporting officers": ["SYNTHETIC,DRIVER"],
    "booking officer": ["2002"],
    ...overrides,
  };
}

// Without `incidents`, the booking is on one row: the first value of each of
// the row's three fields, with the booking's enrichment.
function arrest(overrides: Partial<NormalizedArrest>): NormalizedArrest {
  const booking = bookingOf(overrides);
  return {
    incidents: [
      {
        incidentNumber: booking.fieldValues["incident number"][0]!,
        bookingAddress: booking.fieldValues.Booking_Address[0]!,
        arrestLocation: booking.fieldValues["arrest location"][0]!,
        enrichment: booking.enrichment,
      },
    ],
    ...booking,
  };
}

function bookingOf(
  overrides: Partial<NormalizedArrest>,
): Omit<NormalizedArrest, "incidents"> & Partial<NormalizedArrest> {
  return {
    fieldValues: fields(),
    officerNames: ["MATTHEW JONES"],
    year: "2020",
    month: "2020-01",
    isoWeek: "2020-W01",
    dayOfWeek: "Wed",
    hour: "00",
    bookingNo: "1",
    sourceRowCount: 1,
    sourceDistrict: "3",
    charges: [{ code: "A", offense: "PUBLIC INTOXICATION", level: "MC" }],
    offenses: [],
    enrichment: {
      beat: null,
      beatStatus: "unavailable",
      incomeTract: null,
      income: null,
      incomeStatus: "unavailable",
      arrestGeocode: null,
      homePoint: null,
    },
    ...overrides,
  };
}

function records(
  manifest: SourceManifest,
  kind: string,
): Record<string, { metadata?: unknown; spec: unknown }> {
  const artifact = manifest.artifacts.find((a) => a.kind === kind);
  expect(artifact, `missing artifact ${kind}`).toBeDefined();
  return artifact!.records;
}

describe("arrests run", () => {
  it("emits one profile per resolved officer and reports unresolved names", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const state = path.join(dir, "state");
    await mkdir(state, { recursive: true });
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    const arrests = [
      arrest({
        officerNames: ["MATTHEW JONES", "M JONES"],
        year: "2020",
        bookingNo: "1",
      }),
      arrest({
        officerNames: ["MATTHEW JONES"],
        year: "2021",
        bookingNo: "2",
        charges: [{ code: "B", offense: "THEFT", level: "MC" }],
      }),
      arrest({
        officerNames: ["BRENDON FOWLER"],
        year: "2021",
        bookingNo: "3",
      }),
      arrest({
        officerNames: ["NOBODY KNOWN"],
        year: "2021",
        bookingNo: "4",
        charges: [],
      }),
    ];
    await writeFile(
      jsonl,
      arrests.map((a) => JSON.stringify(a)).join("\n"),
      "utf8",
    );

    await writeFile(
      path.join(dir, "analytics-provenance.json"),
      JSON.stringify({
        beatBoundaries: boundaries,
        provenance: { workbookSha256: "hash" },
        audit: { sourceArrestRows: 4 },
      }),
    );
    const manifest = await transform({
      paths: [jsonl, path.join(dir, "analytics-provenance.json")],
      readXlsx: (() => {
        throw new Error("unused");
      }) as never,
      state,
      emit: async () => {},
      env: {},
      data,
    });

    expect(
      records(manifest, "AgencyArrestProfiles").irving?.spec,
    ).toMatchObject({
      agency_id: "irving",
      breakdowns: { arrest_beat_boundaries: boundaries },
      coverage: {
        totalArrests: 4,
        arrestsWithNoResolvedOfficer: 1,
        unresolvedNameCount: 1,
      },
    });
    expect(
      records(manifest, "AgencyArrestProfiles").irving?.spec,
    ).toMatchObject({
      coverage: {
        dataQualityFindings: [
          {
            code: "bookings_without_matching_charge_records",
            count: 1,
            totalBookings: 4,
            reason: "unknown",
          },
        ],
      },
    });
    const profiles = records(manifest, "ArrestProfiles");
    expect(Object.keys(profiles).sort()).toEqual(["ap-fowler", "ap-jones"]);

    const jones = profiles["ap-jones"]!.spec as {
      agency_personnel_id: string;
      coverage: { totalArrests: number };
      breakdowns: Record<string, Record<string, number>>;
    };
    expect(jones.agency_personnel_id).toBe("ap-jones");
    expect(jones.coverage.totalArrests).toBe(2);
    expect(jones.breakdowns.by_year).toEqual({ "2020": 1, "2021": 1 });
    expect(jones.breakdowns.arrests_by_offense).toEqual({
      "PUBLIC INTOXICATION": 1,
      THEFT: 1,
    });

    const report = JSON.parse(
      await readFile(path.join(state, "arrest-report.json"), "utf8"),
    ) as {
      totalArrests: number;
      officersProfiled: number;
      unresolvedNameCount: number;
      arrestsWithNoResolvedOfficer: number;
    };
    expect(report.totalArrests).toBe(4);
    expect(report.officersProfiled).toBe(2);
    expect(report.unresolvedNameCount).toBe(1);
    expect(report.arrestsWithNoResolvedOfficer).toBe(1);

    expect(manifest.accounting).toEqual([
      {
        input: "arrests-normalized.jsonl",
        read: 4,
        emitted: 4,
        reported: 0,
        notSelected: {},
      },
      {
        input: "analytics-provenance.json",
        read: 1,
        emitted: 1,
        reported: 0,
        notSelected: {},
      },
    ]);
  });

  it("gives the arrest to the linked one of two people in one officer text, and does not count the text as unresolved", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const state = path.join(dir, "state");
    await mkdir(state, { recursive: true });
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    await writeFile(
      jsonl,
      [
        arrest({ officerNames: ["BRENDON FOWLER AND MARY SMITH"] }),
        arrest({ officerNames: ["NOBODY KNOWN"], bookingNo: "2" }),
      ]
        .map((a) => JSON.stringify(a))
        .join("\n"),
      "utf8",
    );
    const provenance = path.join(dir, "analytics-provenance.json");
    await writeFile(
      provenance,
      JSON.stringify({
        beatBoundaries: boundaries,
        provenance: { workbookSha256: "hash" },
        audit: { sourceArrestRows: 2 },
      }),
    );
    const manifest = await transform({
      paths: [jsonl, provenance],
      readXlsx: (() => {
        throw new Error("unused");
      }) as never,
      state,
      emit: async () => {},
      env: {},
      data: {
        ...data,
        resolvePersonnel: personnelResolver(({ text }) =>
          text === "BRENDON FOWLER AND MARY SMITH"
            ? [
                { agencyPersonnelId: "ap-fowler" },
                { reason: "no-officer", name: "Mary Smith" },
              ]
            : undefined,
        ),
      },
    });
    expect(Object.keys(records(manifest, "ArrestProfiles"))).toEqual([
      "ap-fowler",
    ]);
    expect(
      records(manifest, "AgencyArrestProfiles").irving?.spec,
    ).toMatchObject({
      coverage: { arrestsWithNoResolvedOfficer: 1, unresolvedNameCount: 1 },
    });
  });

  it("skips and logs a blank officer name, and does not count it as unresolved (owner, 2026-12-22)", async () => {
    const lines: string[] = [];
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const state = path.join(dir, "state");
    await mkdir(state, { recursive: true });
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    await writeFile(
      jsonl,
      [
        arrest({ officerNames: ["MATTHEW JONES", "  ", ""] }),
        arrest({ officerNames: ["NOBODY KNOWN"], bookingNo: "2" }),
        arrest({ officerNames: [" ", ""], bookingNo: "3" }),
      ]
        .map((a) => JSON.stringify(a))
        .join("\n"),
      "utf8",
    );
    const provenance = path.join(dir, "analytics-provenance.json");
    await writeFile(
      provenance,
      JSON.stringify({
        beatBoundaries: boundaries,
        provenance: { workbookSha256: "hash" },
        audit: { sourceArrestRows: 3 },
      }),
    );
    const manifest = await transform({
      paths: [jsonl, provenance],
      readXlsx: (() => {
        throw new Error("unused");
      }) as never,
      state,
      emit: async () => {},
      env: {},
      data,
      logger: { info: (line) => lines.push(line) },
    });
    expect(
      records(manifest, "AgencyArrestProfiles").irving?.spec,
    ).toMatchObject({
      // Booking 3 names only blanks: it has no officer, and no name counts.
      coverage: { arrestsWithNoResolvedOfficer: 2, unresolvedNameCount: 1 },
    });
    const report = JSON.parse(
      await readFile(path.join(state, "arrest-report.json"), "utf8"),
    ) as { unresolvedNameCount: number };
    expect(report.unresolvedNameCount).toBe(1);
    // One line for each booking, however many blank names it has.
    expect(lines.filter((line) => line.includes("blank"))).toEqual([
      "gov/irvingtx/arrests: booking 1 has 2 blank officer names; they are skipped.",
      "gov/irvingtx/arrests: booking 3 has 2 blank officer names; they are skipped.",
    ]);
  });

  it("round trips more than 100 officer profiles through canonical IO without shared aliases", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    const provenancePath = path.join(dir, "analytics-provenance.json");
    const income = {
      estimate: 50000,
      marginOfError: 1000,
      annotation: null,
      marginOfErrorAnnotation: null,
      topcoded: false,
    };
    const arrests = Array.from({ length: 150 }, (_, i) =>
      arrest({
        bookingNo: String(i),
        officerNames: [`OFFICER ${i}`],
        enrichment: {
          beat: "1",
          beatStatus: "matched",
          incomeTract: "tract",
          income,
          incomeStatus: "matched",
          arrestGeocode: null,
          homePoint: null,
        },
      }),
    );
    await writeFile(jsonl, arrests.map((a) => JSON.stringify(a)).join("\n"));
    await writeFile(
      provenancePath,
      JSON.stringify({
        beatBoundaries: boundaries,
        provenance: {
          workbook: { sha256: "hash" },
          census: { vintage: "2024" },
          income: { vintage: "ACS2024_Current" },
        },
        audit: {},
      }),
    );
    const manifest = await transform({
      paths: [jsonl, provenancePath],
      readXlsx: (() => {
        throw new Error("unused");
      }) as never,
      state: dir,
      emit: async () => {},
      env: {},
      data: {
        ...data,
        resolvePersonnel: personnelResolver(({ text }) => text),
      },
    });
    const artifact = manifest.artifacts.find(
      (a) => a.kind === "ArrestProfiles",
    )!;
    const envelope = ArrestProfiles.schema.parse({
      apiVersion: "policeconduct.org/intake/v1alpha1",
      kind: "ArrestProfiles",
      metadata: { namespace: "test", name: "profiles" },
      spec: { records: artifact.records },
    });
    const written = await ArrestProfiles.write(dir, envelope);
    const read = await ArrestProfiles.read(written.path, { raw: true });
    expect(Object.keys(read.spec.records)).toHaveLength(150);
    expect(read.spec.records["OFFICER 149"]?.spec.coverage).toMatchObject({
      totalArrests: 1,
      provenance: { workbook: { sha256: "hash" } },
    });
  });

  it("rejects obsolete normalized records and requires acquisition provenance", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    const context = {
      paths: [jsonl],
      readXlsx: (() => {
        throw new Error("unused");
      }) as never,
      state: dir,
      emit: async () => {},
      env: {},
      data,
    };
    await writeFile(
      jsonl,
      JSON.stringify({ officerNames: [], offense: "THEFT", chargeLevel: "MC" }),
    );
    await expect(transform(context)).rejects.toThrow();
    await writeFile(jsonl, JSON.stringify(arrest({})));
    await expect(transform(context)).rejects.toThrow(/analytics-provenance/);
  });

  it("fails loud when the agency does not resolve", async () => {
    const noAgency: TransformDataContext = {
      ...data,
      async resolveAgency() {
        return null;
      },
    };
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    await writeFile(jsonl, JSON.stringify(arrest({})), "utf8");
    await writeFile(
      path.join(dir, "analytics-provenance.json"),
      JSON.stringify({ provenance: {}, audit: {}, beatBoundaries: boundaries }),
    );
    await expect(
      transform({
        paths: [jsonl, path.join(dir, "analytics-provenance.json")],
        readXlsx: (() => {
          throw new Error("unused");
        }) as never,
        state: dir,
        emit: async () => {},
        env: {},
        data: noAgency,
      }),
    ).rejects.toThrow(/does not resolve to an agency/);
  });

  it("throws its own error when the data context has no resolveAgency", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    await writeFile(jsonl, JSON.stringify(arrest({})), "utf8");
    await writeFile(
      path.join(dir, "analytics-provenance.json"),
      JSON.stringify({ provenance: {}, audit: {}, beatBoundaries: boundaries }),
    );
    await expect(
      transform({
        paths: [jsonl, path.join(dir, "analytics-provenance.json")],
        readXlsx: (() => {
          throw new Error("unused");
        }) as never,
        state: dir,
        emit: async () => {},
        env: {},
        data: { resolvePersonnel: data.resolvePersonnel },
      }),
    ).rejects.toThrow(
      "gov/irvingtx/arrests: the data context has no resolveAgency.",
    );
  });

  it.each(brokenAnswerCounts)(
    "stops when the officer matcher gives %s answers",
    async (_label, change) => {
      const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
      tempDirs.push(dir);
      const jsonl = path.join(dir, "arrests-normalized.jsonl");
      await writeFile(
        jsonl,
        [
          arrest({ officerNames: ["MATTHEW JONES"] }),
          arrest({ officerNames: ["BRENDON FOWLER"], bookingNo: "2" }),
        ]
          .map((a) => JSON.stringify(a))
          .join("\n"),
        "utf8",
      );
      const provenance = path.join(dir, "analytics-provenance.json");
      await writeFile(
        provenance,
        JSON.stringify({
          beatBoundaries: boundaries,
          provenance: { workbookSha256: "hash" },
          audit: { sourceArrestRows: 2 },
        }),
      );
      const { message, error } = await brokenAnswers(
        "gov/irvingtx/arrests",
        data.resolvePersonnel,
        change,
        (broken) =>
          transform({
            paths: [jsonl, provenance],
            readXlsx: (() => {
              throw new Error("unused");
            }) as never,
            state: dir,
            emit: async () => {},
            env: {},
            data: { ...data, ...broken },
          }),
      );
      expect(error.message).toBe(message);
    },
  );
});

describe("arrest records (import-arrest-records)", () => {
  const income = {
    estimate: 250000,
    marginOfError: null,
    annotation: "250,000+",
    marginOfErrorAnnotation: "*****",
    topcoded: true,
  };
  async function run(
    arrests: NormalizedArrest[],
    resolvePersonnel = data.resolvePersonnel,
  ) {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    await writeFile(jsonl, arrests.map((a) => JSON.stringify(a)).join("\n"));
    const provenance = path.join(dir, "analytics-provenance.json");
    await writeFile(
      provenance,
      JSON.stringify({
        beatBoundaries: boundaries,
        provenance: { income: { vintage: "ACS2024_Current" } },
        audit: {},
      }),
    );
    return transform({
      paths: [jsonl, provenance],
      readXlsx: (() => {
        throw new Error("unused");
      }) as never,
      state: dir,
      emit: async () => {},
      env: {},
      data: { ...data, resolvePersonnel },
    });
  }
  // The records pass the kind's canonical IO.
  const validRecords = (kind: keyof typeof ARTIFACT_MODULES, ofKind: unknown) =>
    ARTIFACT_MODULES[kind].envelope.schema.parse({
      apiVersion: "policeconduct.org/intake/v1alpha1",
      kind,
      metadata: { namespace: "test", name: "records" },
      spec: { records: ofKind },
    });
  const agencyDefects = (manifest: SourceManifest) =>
    (
      records(manifest, "Agencies")["irving-police-department"]!.metadata as {
        defects: { code: string; value: unknown }[];
      }
    ).defects;

  const matched = {
    beat: "1",
    beatStatus: "matched",
    incomeTract: "48113000100",
    income,
    incomeStatus: "matched",
    arrestGeocode: {
      latitude: 32.6,
      longitude: -96.6,
      method: "exact official full address",
      quality: "HIGH",
    },
    homePoint: { latitude: 32.5, longitude: -96.5 },
  };
  const unplaced = {
    beat: null,
    beatStatus: "missing_geocode_evidence",
    incomeTract: null,
    income: null,
    incomeStatus: "geocoder_no_match",
    arrestGeocode: null,
    homePoint: null,
  };

  it("emits one arrest for a booking with every field the source gives once for the booking", async () => {
    const manifest = await run([
      arrest({ bookingNo: "1000001", sourceRowCount: 3, enrichment: matched }),
      arrest({
        bookingNo: "1000002",
        fieldValues: fields({
          Arrest_Time: [""],
          "booking date": [""],
          "booking time": [""],
          District: [""],
        }),
      }),
    ]);
    const arrests = records(manifest, "Arrests");
    expect(Object.keys(arrests)).toEqual(["1000001", "1000002"]);
    expect(arrests["1000001"]!.spec).toEqual({
      agency_id: "irving",
      booking_number: "1000001",
      arrestee_name: "EXAMPLE,PERSON",
      arrest_date: "2020-01-01",
      arrest_time: "13:45:00",
      source_district: "3",
      source_row_count: 3,
      report_no: "200000001",
      arr_officer_badge: "1001",
      arrest_officer_name: "JONES,MATTHEW",
      booking_date: "2020-01-02",
      booking_time: "00:05:00",
      assisting_officers: null,
      transporting_officers: "SYNTHETIC,DRIVER",
      booking_officer: "2002",
    });
    expect(arrests["1000002"]!.spec).toMatchObject({
      arrest_time: null,
      booking_date: null,
      booking_time: null,
      source_district: null,
    });
    validRecords("Arrests", arrests);
    expect(records(manifest, "PoliceBeats")).toEqual({
      "1": {
        spec: {
          agency_id: "irving",
          code: "1",
          name: "1",
          geometry: boundaries[0]!.geometry,
        },
      },
    });
    validRecords("PoliceBeats", records(manifest, "PoliceBeats"));
    expect(records(manifest, "CensusTractHouseholdIncomes")).toEqual({
      "48113000100": {
        spec: {
          tract_geoid: "48113000100",
          estimate: 250000,
          margin_of_error: null,
          estimate_annotation: "250,000+",
          margin_of_error_annotation: "*****",
          topcoded: true,
          vintage: "ACS2024_Current",
        },
      },
    });
    validRecords(
      "CensusTractHouseholdIncomes",
      records(manifest, "CensusTractHouseholdIncomes"),
    );
  });

  it("emits one incident for each row of a booking, with its own incident number, home address, arrest location and beat, in source order", async () => {
    const manifest = await run([
      arrest({
        bookingNo: "1000001",
        sourceRowCount: 2,
        // The booking as a whole has conflict statuses; each row has its own.
        fieldValues: fields({
          Booking_Address: [
            "1 EXAMPLE ST, A PLACE, TX 00001",
            "2 OTHER ST, A PLACE, TX 00001",
          ],
          "incident number": ["200000012", "200000011"],
          "arrest location": ["100 EXAMPLE RD", "EXAMPLE RD/OTHER RD"],
        }),
        incidents: [
          {
            incidentNumber: "200000012",
            bookingAddress: "1 EXAMPLE ST, A PLACE, TX 00001",
            arrestLocation: "100 EXAMPLE RD",
            enrichment: matched,
          },
          {
            incidentNumber: "200000011",
            bookingAddress: "2 OTHER ST, A PLACE, TX 00001",
            arrestLocation: "EXAMPLE RD/OTHER RD",
            enrichment: unplaced,
          },
        ],
      }),
      arrest({ bookingNo: "1000002" }),
    ]);
    expect(Object.keys(records(manifest, "Arrests"))).toEqual([
      "1000001",
      "1000002",
    ]);
    const incidents = records(manifest, "ArrestIncidents");
    expect(incidents).toEqual({
      "1000001:incident:1": {
        spec: {
          arrest_id: "1000001",
          source_ordinal: 1,
          incident_number: "200000012",
          arrestee_home_address: "1 EXAMPLE ST, A PLACE, TX 00001",
          arrestee_home_latitude: 32.5,
          arrestee_home_longitude: -96.5,
          residential_tract_geoid: "48113000100",
          arrest_location: "100 EXAMPLE RD",
          arrest_latitude: 32.6,
          arrest_longitude: -96.6,
          arrest_geocode_method: "exact official full address",
          arrest_geocode_quality: "HIGH",
          police_beat_id: "1",
          beat_status: "matched",
          income_status: "matched",
        },
      },
      "1000001:incident:2": {
        spec: {
          arrest_id: "1000001",
          source_ordinal: 2,
          incident_number: "200000011",
          arrestee_home_address: "2 OTHER ST, A PLACE, TX 00001",
          arrestee_home_latitude: null,
          arrestee_home_longitude: null,
          residential_tract_geoid: null,
          arrest_location: "EXAMPLE RD/OTHER RD",
          arrest_latitude: null,
          arrest_longitude: null,
          arrest_geocode_method: null,
          arrest_geocode_quality: null,
          police_beat_id: null,
          beat_status: "missing_geocode_evidence",
          income_status: "geocoder_no_match",
        },
      },
      "1000002:incident:1": {
        spec: {
          arrest_id: "1000002",
          source_ordinal: 1,
          incident_number: "200000011",
          arrestee_home_address: "1 EXAMPLE ST, A PLACE, TX 00001",
          arrestee_home_latitude: null,
          arrestee_home_longitude: null,
          residential_tract_geoid: null,
          arrest_location: "100 EXAMPLE RD",
          arrest_latitude: null,
          arrest_longitude: null,
          arrest_geocode_method: null,
          arrest_geocode_quality: null,
          police_beat_id: null,
          beat_status: "unavailable",
          income_status: "unavailable",
        },
      },
    });
    validRecords("ArrestIncidents", incidents);
    // The tract of an incident's home address has its income row.
    expect(
      Object.keys(records(manifest, "CensusTractHouseholdIncomes")),
    ).toEqual(["48113000100"]);
  });

  it("keeps a row with no incident number, home address or arrest location as an incident with null fields", async () => {
    const manifest = await run([
      arrest({
        sourceRowCount: 2,
        incidents: [
          {
            incidentNumber: "",
            bookingAddress: "",
            arrestLocation: "",
            enrichment: unplaced,
          },
          {
            incidentNumber: "200000011",
            bookingAddress: "1 EXAMPLE ST, A PLACE, TX 00001",
            arrestLocation: "100 EXAMPLE RD",
            enrichment: matched,
          },
        ],
      }),
    ]);
    const incidents = records(manifest, "ArrestIncidents");
    expect(Object.keys(incidents)).toEqual(["1:incident:1", "1:incident:2"]);
    expect(incidents["1:incident:1"]!.spec).toMatchObject({
      source_ordinal: 1,
      incident_number: null,
      arrestee_home_address: null,
      arrest_location: null,
    });
    expect(incidents["1:incident:2"]!.spec).toMatchObject({
      source_ordinal: 2,
      incident_number: "200000011",
    });
    validRecords("ArrestIncidents", incidents);
  });

  it("counts an arrest in arrest_without_beat only when none of its incidents has a beat", async () => {
    const incident = (enrichment: typeof matched | typeof unplaced) => ({
      incidentNumber: "200000011",
      bookingAddress: "1 EXAMPLE ST, A PLACE, TX 00001",
      arrestLocation: "100 EXAMPLE RD",
      enrichment,
    });
    const manifest = await run([
      arrest({
        bookingNo: "1",
        sourceRowCount: 2,
        incidents: [incident(unplaced), incident(matched)],
      }),
      arrest({
        bookingNo: "2",
        sourceRowCount: 2,
        incidents: [incident(unplaced), incident(unplaced)],
      }),
    ]);
    expect(agencyDefects(manifest)).toMatchObject([
      { code: "arrest_without_beat", value: 1 },
    ]);
  });

  it("stops on an incident whose beat has no patrol boundary", async () => {
    await expect(
      run([
        arrest({
          sourceRowCount: 2,
          incidents: [
            {
              incidentNumber: "200000011",
              bookingAddress: "",
              arrestLocation: "100 EXAMPLE RD",
              enrichment: unplaced,
            },
            {
              incidentNumber: "200000012",
              bookingAddress: "",
              arrestLocation: "EXAMPLE RD/OTHER RD",
              enrichment: { ...unplaced, beat: "99", beatStatus: "matched" },
            },
          ],
        }),
      ]),
    ).rejects.toThrow("Missing patrol boundary for beat 99");
  });

  it("stores a redacted field as the release shows it", async () => {
    const manifest = await run([
      arrest({
        fieldValues: fields({
          Booking_Name: ["[REDACTED]"],
          Booking_Address: ["[REDACTED]"],
        }),
      }),
    ]);
    expect(records(manifest, "Arrests")["1"]!.spec).toMatchObject({
      arrestee_name: "[REDACTED]",
    });
    expect(
      records(manifest, "ArrestIncidents")["1:incident:1"]!.spec,
    ).toMatchObject({
      arrestee_home_address: "[REDACTED]",
      arrestee_home_latitude: null,
      arrestee_home_longitude: null,
      residential_tract_geoid: null,
    });
  });

  it("emits one charge and one offense for each source row, with its position, and keeps exact repeats", async () => {
    const charge = { code: "C1", offense: "SYNTHETIC CHARGE  ", level: "MA" };
    const manifest = await run([
      arrest({
        bookingNo: "1000001",
        charges: [
          charge,
          charge,
          { code: "C2", offense: "OTHER", level: "MB" },
        ],
        offenses: [
          { code: "O1", description: "SYNTHETIC OFFENSE", sourceOffenses: "1" },
        ],
      }),
      arrest({ bookingNo: "1000002", charges: [], offenses: [] }),
    ]);
    expect(records(manifest, "ArrestCharges")).toEqual({
      "1000001:charge:1": {
        spec: {
          arrest_id: "1000001",
          charge_code: "C1",
          charge_literal: "SYNTHETIC CHARGE  ",
          charge_level: "MA",
          source_ordinal: 1,
        },
      },
      "1000001:charge:2": {
        spec: {
          arrest_id: "1000001",
          charge_code: "C1",
          charge_literal: "SYNTHETIC CHARGE  ",
          charge_level: "MA",
          source_ordinal: 2,
        },
      },
      "1000001:charge:3": {
        spec: {
          arrest_id: "1000001",
          charge_code: "C2",
          charge_literal: "OTHER",
          charge_level: "MB",
          source_ordinal: 3,
        },
      },
    });
    expect(records(manifest, "ArrestOffenses")).toEqual({
      "1000001:offense:1": {
        spec: {
          arrest_id: "1000001",
          offense_code: "O1",
          description: "SYNTHETIC OFFENSE",
          source_offenses: "1",
          source_ordinal: 1,
        },
      },
    });
    validRecords("ArrestCharges", records(manifest, "ArrestCharges"));
    validRecords("ArrestOffenses", records(manifest, "ArrestOffenses"));
    // The booking without charges is stored.
    expect(Object.keys(records(manifest, "Arrests"))).toEqual([
      "1000001",
      "1000002",
    ]);
  });

  it("links each resolved officer of a booking with the name as the source wrote it, and no link for a name that does not resolve", async () => {
    const manifest = await run(
      [
        arrest({
          bookingNo: "1000001",
          officerNames: ["MATTHEW JONES AND BRENDON FOWLER"],
          fieldValues: fields({
            Arrest_Officer_Name: ["JONES,MATTHEW AND FOWLER,BRENDON"],
          }),
        }),
        arrest({
          bookingNo: "1000002",
          officerNames: ["NOBODY KNOWN"],
          fieldValues: fields({ Arrest_Officer_Name: ["KNOWN,NOBODY"] }),
        }),
      ],
      personnelResolver(({ agencyIds, text }) => {
        expect(agencyIds).toEqual(["irving"]);
        return text === "MATTHEW JONES AND BRENDON FOWLER"
          ? [
              { agencyPersonnelId: "ap-jones" },
              { agencyPersonnelId: "ap-fowler" },
            ]
          : undefined;
      }),
    );
    expect(records(manifest, "ArrestAgencyPersonnel")).toEqual({
      "1000001|ap-jones": {
        spec: {
          arrest_id: "1000001",
          agency_personnel_id: "ap-jones",
          role: "arresting",
          source_officer_name: "JONES,MATTHEW AND FOWLER,BRENDON",
        },
      },
      "1000001|ap-fowler": {
        spec: {
          arrest_id: "1000001",
          agency_personnel_id: "ap-fowler",
          role: "arresting",
          source_officer_name: "JONES,MATTHEW AND FOWLER,BRENDON",
        },
      },
    });
    validRecords(
      "ArrestAgencyPersonnel",
      records(manifest, "ArrestAgencyPersonnel"),
    );
    // The unmatched booking is still an arrest of the agency.
    expect(records(manifest, "Arrests")["1000002"]!.spec).toMatchObject({
      agency_id: "irving",
      arrest_officer_name: "KNOWN,NOBODY",
    });
    expect(agencyDefects(manifest)).toMatchObject([
      { code: "arrest_without_beat", value: 2 },
      { code: "arrest_officer_not_matched", value: 1 },
    ]);
  });

  it("reports each agency finding once on the agency, with its count", async () => {
    const manifest = await run([
      arrest({ bookingNo: "1", officerNames: [], charges: [] }),
      arrest({ bookingNo: "2", officerNames: [] }),
      arrest({ bookingNo: "3", officerNames: [""] }),
      arrest({ bookingNo: "4", officerNames: ["NOBODY KNOWN"] }),
      arrest({
        bookingNo: "5",
        charges: [],
        enrichment: {
          beat: "1",
          beatStatus: "matched",
          incomeTract: null,
          income: null,
          incomeStatus: "unavailable",
          arrestGeocode: null,
          homePoint: null,
        },
      }),
    ]);
    expect(records(manifest, "Agencies")).toEqual({
      "irving-police-department": {
        metadata: {
          action: "PATCH",
          selector: { name: "Irving Police Department" },
          defects: [
            {
              code: "arrest_without_beat",
              type: "warning",
              field: "arrests",
              value: 4,
              message:
                "No police beat is recorded for 4 of this agency's arrests.",
              source_namespace: "gov/irvingtx/arrests",
              source_record_id: "irving-police-department",
            },
            {
              code: "arrest_officer_not_identified",
              type: "warning",
              field: "arrests",
              value: 3,
              message:
                "The records for 3 of this agency's arrests do not name the arresting officer.",
              source_namespace: "gov/irvingtx/arrests",
              source_record_id: "irving-police-department",
            },
            {
              code: "arrest_officer_not_matched",
              type: "warning",
              field: "arrests",
              value: 1,
              message:
                "The records for 1 of this agency's arrests name an arresting officer who is not matched to an officer on this agency's roster.",
              source_namespace: "gov/irvingtx/arrests",
              source_record_id: "irving-police-department",
            },
            {
              code: "arrest_without_charge_records",
              type: "warning",
              field: "arrests",
              value: 2,
              message:
                "No charge record is linked to 2 of this agency's arrests.",
              source_namespace: "gov/irvingtx/arrests",
              source_record_id: "irving-police-department",
            },
          ],
        },
        spec: {},
      },
    });
  });

  it("emits the agency record with no finding when every booking has a beat, a matched officer and a charge record", async () => {
    const manifest = await run([
      arrest({
        enrichment: {
          beat: "1",
          beatStatus: "matched",
          incomeTract: null,
          income: null,
          incomeStatus: "unavailable",
          arrestGeocode: null,
          homePoint: null,
        },
      }),
    ]);
    expect(agencyDefects(manifest)).toEqual([]);
  });

  it("stops before any officer is looked up when the rows of a booking disagree on a field an arrest stores once, naming each booking and field", async () => {
    let asked = false;
    await expect(
      run(
        [
          arrest({
            bookingNo: "1000001",
            fieldValues: fields({
              Booking_Name: ["EXAMPLE,PERSON", "EXAMPLE,OTHER"],
            }),
          }),
          // Rows that differ in the three fields an incident holds do not stop it.
          arrest({
            bookingNo: "1000002",
            fieldValues: fields({
              Booking_Address: [
                "1 EXAMPLE ST, A PLACE, TX 00001",
                "2 OTHER ST, A PLACE, TX 00001",
              ],
              "incident number": ["200000011", ""],
              "arrest location": ["100 EXAMPLE RD", ""],
            }),
          }),
          arrest({
            bookingNo: "1000003",
            fieldValues: fields({ "booking officer": ["2002", ""] }),
          }),
        ],
        async (queries) => {
          asked = true;
          return queries.map(() => [{ reason: "no-officer" as const }]);
        },
      ),
    ).rejects.toThrow(
      "gov/irvingtx/arrests: an arrest record stores one value for each of these fields, but the rows of a booking disagree: booking 1000001 on Booking_Name; booking 1000003 on booking officer. No value is picked, so nothing is produced.",
    );
    expect(asked).toBe(false);
  });

  it("stops on a booking with no arrest date, and on a time it cannot read", async () => {
    await expect(
      run([arrest({ fieldValues: fields({ Arrest_Date: [""] }) })]),
    ).rejects.toThrow(
      "gov/irvingtx/arrests: booking 1 has no Arrest_Date; an arrest record needs one.",
    );
    await expect(
      run([arrest({ fieldValues: fields({ "booking time": ["noon"] }) })]),
    ).rejects.toThrow(
      'gov/irvingtx/arrests: booking 1 has a booking time that is not a time: "noon".',
    );
    await expect(
      run([arrest({ fieldValues: fields({ "booking date": ["soon"] }) })]),
    ).rejects.toThrow(
      'gov/irvingtx/arrests: booking 1 has a booking date that is not a date: "soon".',
    );
  });
});
