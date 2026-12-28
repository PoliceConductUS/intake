import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, expect } from "vitest";
import { ArrestProfiles } from "../../../../../src/shared/io/index.js";
import { ARTIFACT_MODULES } from "../../../../../src/shared/io/artifact-modules.js";
import { transform } from "../../../../../sources/gov/irvingtx/arrests/transform.js";
import type {
  BookingOfficer,
  NormalizedArrest,
} from "../../../../../sources/gov/irvingtx/arrests/arrest.js";
import type {
  ArrestOfficerEntry,
  ArrestOfficerLinks,
  TransformDataContext,
  SourceManifest,
} from "../../../../../src/cli/transform/source-transform.js";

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

// Stands in for the data context's link of arrest officers. An entry with a
// TCOLE ID from the placed file is the officer `ap-<TCOLE ID>`; an entry with
// none is Matthew Jones or Brendon Fowler by its name as written, and anyone
// else has no TCOLE ID. The source itself compares no badge and no name.
const OFFICERS: Record<string, { guid: string; id: string }> = {
  "JONES,MATTHEW": { guid: "2004", id: "ap-jones" },
  "FOWLER,BRENDON": { guid: "2005", id: "ap-fowler" },
};
const linkArrestOfficers =
  (
    badgeNumbers: ArrestOfficerLinks["badgeNumbers"] = [],
    seen: ArrestOfficerEntry[] = [],
  ): NonNullable<TransformDataContext["linkArrestOfficers"]> =>
  async ({ agencyId, entries }) => {
    expect(agencyId).toBe("irving");
    seen.push(...entries);
    return {
      links: entries.map((entry) => {
        if (entry.tcolePublicGuid !== null)
          return {
            tcolePublicGuid: entry.tcolePublicGuid,
            filledBy: "file" as const,
            agencyPersonnelId: `ap-${entry.tcolePublicGuid}`,
            currentAgencyPersonnelId: `ap-${entry.tcolePublicGuid}`,
          };
        const officer = entry.name === null ? undefined : OFFICERS[entry.name];
        return officer === undefined
          ? {
              tcolePublicGuid: null,
              filledBy: null,
              agencyPersonnelId: null,
              currentAgencyPersonnelId: null,
            }
          : {
              tcolePublicGuid: officer.guid,
              filledBy: "name alone" as const,
              agencyPersonnelId: officer.id,
              currentAgencyPersonnelId: officer.id,
            };
      }),
      badgeNumbers,
    };
  };
const data: TransformDataContext = {
  async resolveAgency({ agencyName }) {
    return agencyName === "Irving Police Department"
      ? { agencyId: "irving" }
      : null;
  },
  // The source does not match a name itself (ADR 0051).
  async resolvePersonnel() {
    throw new Error("gov/irvingtx/arrests does not call resolvePersonnel.");
  },
  linkArrestOfficers: linkArrestOfficers(),
};

// An officer of a booking as acquire writes it.
const officer = (
  badge: string,
  name: string | null,
  tcolePublicGuid: string | null = null,
): BookingOfficer => ({ badge, name, tcolePublicGuid });
// A booking's officers: the arresting officer only, unless a role is given.
const officers = (
  roles: Partial<NormalizedArrest["officers"]> = {},
): NormalizedArrest["officers"] => ({
  arresting: officer("1001", "JONES,MATTHEW"),
  assisting: null,
  transporting: null,
  booking: null,
  ...roles,
});
const arrestedBy = (name: string | null, badge = "1001") =>
  officers({ arresting: officer(badge, name) });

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
    officers: officers(),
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
  it("emits one profile for each officer with an arresting link, counts the arresting names with no TCOLE ID, and writes no file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const state = path.join(dir, "state");
    await mkdir(state, { recursive: true });
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    const arrests = [
      arrest({ year: "2020", bookingNo: "1" }),
      arrest({
        year: "2021",
        bookingNo: "2",
        charges: [{ code: "B", offense: "THEFT", level: "MC" }],
      }),
      arrest({
        officers: arrestedBy("FOWLER,BRENDON"),
        year: "2021",
        bookingNo: "3",
      }),
      arrest({
        officers: arrestedBy("KNOWN,NOBODY"),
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

    expect(
      records(manifest, "AgencyArrestProfiles").irving?.spec,
    ).toMatchObject({ coverage: { officersProfiled: 2 } });
    // The transform command writes the files of a run; the source writes none.
    expect(await readdir(state)).toEqual([]);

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

  const transformOf = async (
    arrests: NormalizedArrest[],
    lines: string[] = [],
  ) => {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const state = path.join(dir, "state");
    await mkdir(state, { recursive: true });
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    await writeFile(
      jsonl,
      arrests.map((a) => JSON.stringify(a)).join("\n"),
      "utf8",
    );
    const provenance = path.join(dir, "analytics-provenance.json");
    await writeFile(
      provenance,
      JSON.stringify({
        beatBoundaries: boundaries,
        provenance: { workbookSha256: "hash" },
        audit: { sourceArrestRows: arrests.length },
      }),
    );
    return transform({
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
  };

  it("builds an officer's arrest profile from the arresting links only", async () => {
    const manifest = await transformOf([
      // Fowler arrests; Jones assists, transports and books.
      arrest({
        bookingNo: "1",
        officers: officers({
          arresting: officer("1002", "FOWLER,BRENDON"),
          assisting: officer("1001", "JONES,MATTHEW"),
          transporting: officer("1001", "JONES,MATTHEW"),
          booking: officer("1001", null, "2004"),
        }),
      }),
      // No arresting officer has a TCOLE ID; Fowler assists.
      arrest({
        bookingNo: "2",
        officers: officers({
          arresting: officer("9", "KNOWN,NOBODY"),
          assisting: officer("1002", "FOWLER,BRENDON"),
        }),
      }),
      arrest({ bookingNo: "3" }),
    ]);
    const profiles = records(manifest, "ArrestProfiles");
    expect(
      Object.fromEntries(
        Object.entries(profiles).map(([id, { spec }]) => [
          id,
          (spec as { coverage: { totalArrests: number } }).coverage
            .totalArrests,
        ]),
      ),
    ).toEqual({ "ap-fowler": 1, "ap-jones": 1 });
    expect(
      records(manifest, "AgencyArrestProfiles").irving?.spec,
    ).toMatchObject({
      coverage: {
        totalArrests: 3,
        officersProfiled: 2,
        arrestsWithNoResolvedOfficer: 1,
        unresolvedNameCount: 1,
      },
    });
  });

  it("gives the data context every officer entry of the file, in order, with the arrest date, the rows and the file's TCOLE ID", async () => {
    const seen: ArrestOfficerEntry[] = [];
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    await writeFile(
      jsonl,
      [
        arrest({
          bookingNo: "1",
          sourceRowCount: 3,
          officers: {
            arresting: officer("1001", "JONES,MATTHEW"),
            assisting: officer("1167", "PATTERSON,KENNETH", "1342670"),
            transporting: officer("X", "ATF-JENTRY YOST #5758"),
            booking: officer("C1245", null),
          },
        }),
        arrest({
          bookingNo: "2",
          fieldValues: fields({ Arrest_Date: ["2021-03-04T00:00:00.000Z"] }),
          officers: officers({ arresting: officer("", "JONES,MATTHEW") }),
        }),
        arrest({ bookingNo: "3", officers: officers({ arresting: null }) }),
      ]
        .map((a) => JSON.stringify(a))
        .join("\n"),
    );
    const provenance = path.join(dir, "analytics-provenance.json");
    await writeFile(
      provenance,
      JSON.stringify({ beatBoundaries: boundaries, provenance: {}, audit: {} }),
    );
    await transform({
      paths: [jsonl, provenance],
      readXlsx: (() => {
        throw new Error("unused");
      }) as never,
      state: dir,
      emit: async () => {},
      env: {},
      data: { ...data, linkArrestOfficers: linkArrestOfficers([], seen) },
    });
    const first = { booking: "1", date: "2020-01-01", cells: 3 };
    expect(seen).toEqual([
      {
        ...first,
        role: "arresting",
        badge: "1001",
        name: "JONES,MATTHEW",
        tcolePublicGuid: null,
      },
      {
        ...first,
        role: "assisting",
        badge: "1167",
        name: "PATTERSON,KENNETH",
        tcolePublicGuid: "1342670",
      },
      {
        ...first,
        role: "transporting",
        badge: "X",
        name: "ATF-JENTRY YOST #5758",
        tcolePublicGuid: null,
      },
      {
        ...first,
        role: "booking",
        badge: "C1245",
        name: null,
        tcolePublicGuid: null,
      },
      {
        booking: "2",
        date: "2021-03-04",
        cells: 1,
        role: "arresting",
        badge: "",
        name: "JONES,MATTHEW",
        tcolePublicGuid: null,
      },
    ]);
  });

  it("skips and logs a blank officer name, and does not count it as unresolved (owner, 2026-12-22)", async () => {
    const lines: string[] = [];
    const manifest = await transformOf(
      [
        // A badge with no name: the officer is linked by what the data context
        // gives, and the blank name is logged.
        arrest({ bookingNo: "1", officers: arrestedBy(null) }),
        arrest({ bookingNo: "2", officers: arrestedBy("KNOWN,NOBODY") }),
        // No arresting badge and no arresting name.
        arrest({ bookingNo: "3", officers: officers({ arresting: null }) }),
      ],
      lines,
    );
    expect(
      records(manifest, "AgencyArrestProfiles").irving?.spec,
    ).toMatchObject({
      // No booking has an arresting link, and one name has no TCOLE ID.
      coverage: { arrestsWithNoResolvedOfficer: 3, unresolvedNameCount: 1 },
    });
    // One line for each booking.
    expect(lines.filter((line) => line.includes("blank"))).toEqual([
      "gov/irvingtx/arrests: booking 1 has a blank officer name; it is skipped.",
      "gov/irvingtx/arrests: booking 3 has a blank officer name; it is skipped.",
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
        officers: arrestedBy(`OFFICER ${i}`, String(1000 + i)),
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
        linkArrestOfficers: async ({ entries }) => ({
          links: entries.map(({ name, badge }) => ({
            tcolePublicGuid: badge,
            filledBy: "badge and name" as const,
            agencyPersonnelId: name,
            currentAgencyPersonnelId: name,
          })),
          badgeNumbers: [],
        }),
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

  it("throws its own error when the data context has no linkArrestOfficers, or gives another number of links than entries", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "arrests-"));
    tempDirs.push(dir);
    const jsonl = path.join(dir, "arrests-normalized.jsonl");
    await writeFile(jsonl, JSON.stringify(arrest({})), "utf8");
    const provenance = path.join(dir, "analytics-provenance.json");
    await writeFile(
      provenance,
      JSON.stringify({ provenance: {}, audit: {}, beatBoundaries: boundaries }),
    );
    const run = (context: TransformDataContext) =>
      transform({
        paths: [jsonl, provenance],
        readXlsx: (() => {
          throw new Error("unused");
        }) as never,
        state: dir,
        emit: async () => {},
        env: {},
        data: context,
      });
    await expect(
      run({
        resolveAgency: data.resolveAgency,
        resolvePersonnel: data.resolvePersonnel,
      }),
    ).rejects.toThrow(
      "gov/irvingtx/arrests: the data context has no linkArrestOfficers.",
    );
    await expect(
      run({
        ...data,
        linkArrestOfficers: async () => ({ links: [], badgeNumbers: [] }),
      }),
    ).rejects.toThrow(
      "gov/irvingtx/arrests: the data context gave 0 link(s) for 1 officer entries (invariant broken).",
    );
  });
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
    link = data.linkArrestOfficers,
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
      data: { ...data, linkArrestOfficers: link },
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
      { code: "arrest_without_neighborhood_income", value: 1 },
    ]);
  });

  it("counts an arrest in arrest_without_neighborhood_income only when none of its incidents has a tract with an income estimate", async () => {
    const incident = (
      enrichment: NormalizedArrest["incidents"][number]["enrichment"],
    ) => ({
      incidentNumber: "200000011",
      bookingAddress: "1 EXAMPLE ST, A PLACE, TX 00001",
      arrestLocation: "100 EXAMPLE RD",
      enrichment,
    });
    // A tract whose ACS response has no estimate.
    const noEstimate = {
      ...matched,
      incomeTract: "48113000300",
      income: { ...income, estimate: null, topcoded: false },
      incomeStatus: "unavailable_acs_income",
    };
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
      arrest({
        bookingNo: "3",
        sourceRowCount: 2,
        incidents: [incident(noEstimate), incident(unplaced)],
      }),
    ]);
    expect(agencyDefects(manifest)).toMatchObject([
      { code: "arrest_without_beat", value: 1 },
      { code: "arrest_without_neighborhood_income", value: 2 },
    ]);
  });

  it("counts an arrest in arrest_without_district when the source gives it no District", async () => {
    const manifest = await run([
      arrest({ bookingNo: "1", enrichment: matched }),
      arrest({
        bookingNo: "2",
        fieldValues: fields({ District: [""] }),
        enrichment: matched,
      }),
      arrest({
        bookingNo: "3",
        fieldValues: fields({ District: [""] }),
        enrichment: matched,
      }),
    ]);
    expect(agencyDefects(manifest)).toMatchObject([
      {
        code: "arrest_without_district",
        value: 2,
        message: "No district is recorded for 2 of this agency's arrests.",
      },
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

  it("links the officer of each role that has a TCOLE ID, with the role and the name as the source wrote it, and names the link by the booking, the officer and the role", async () => {
    const manifest = await run([
      arrest({
        bookingNo: "1000001",
        officers: {
          arresting: officer("1001", "JONES,MATTHEW"),
          assisting: officer("1002", "FOWLER,BRENDON"),
          transporting: officer("1167", "PATTERSON,KENNETH", "1342670"),
          // A booking officer has a badge only, so the link has no name.
          booking: officer("C1245", null, "1609464"),
        },
      }),
      // One officer in three roles gives three links.
      arrest({
        bookingNo: "1000002",
        officers: {
          arresting: officer("1001", "JONES,MATTHEW"),
          assisting: officer("1001", "JONES,MATTHEW"),
          transporting: officer("1001", "JONES, MATTHEW"),
          booking: officer("1001", null, "2004"),
        },
      }),
      // An officer with no TCOLE ID gives no link.
      arrest({
        bookingNo: "1000003",
        officers: {
          arresting: officer("9", "KNOWN,NOBODY"),
          assisting: officer("X", "ATF-JENTRY YOST #5758"),
          transporting: officer("1002", "FOWLER,BRENDON"),
          booking: officer("C9", null),
        },
        fieldValues: fields({ Arrest_Officer_Name: ["KNOWN,NOBODY"] }),
      }),
    ]);
    const link = (
      arrest_id: string,
      agency_personnel_id: string,
      role: string,
      source_officer_name: string | null,
    ) => ({
      [`${arrest_id}|${agency_personnel_id}|${role}`]: {
        spec: { arrest_id, agency_personnel_id, role, source_officer_name },
      },
    });
    expect(records(manifest, "ArrestAgencyPersonnel")).toEqual({
      ...link("1000001", "ap-jones", "arresting", "JONES,MATTHEW"),
      ...link("1000001", "ap-fowler", "assisting", "FOWLER,BRENDON"),
      ...link("1000001", "ap-1342670", "transporting", "PATTERSON,KENNETH"),
      ...link("1000001", "ap-1609464", "booking", null),
      ...link("1000002", "ap-jones", "arresting", "JONES,MATTHEW"),
      ...link("1000002", "ap-jones", "assisting", "JONES,MATTHEW"),
      // "JONES, MATTHEW" is no name the stand-in knows: no TCOLE ID, no link.
      ...link("1000002", "ap-2004", "booking", null),
      ...link("1000003", "ap-fowler", "transporting", "FOWLER,BRENDON"),
    });
    validRecords(
      "ArrestAgencyPersonnel",
      records(manifest, "ArrestAgencyPersonnel"),
    );
    // The unmatched booking is still an arrest of the agency.
    expect(records(manifest, "Arrests")["1000003"]!.spec).toMatchObject({
      agency_id: "irving",
      arrest_officer_name: "KNOWN,NOBODY",
    });
    expect(agencyDefects(manifest)).toMatchObject([
      { code: "arrest_without_beat", value: 3 },
      { code: "arrest_without_neighborhood_income", value: 3 },
      { code: "arrest_officer_not_matched", value: 1 },
      { code: "arrest_assisting_officer_not_matched", value: 1 },
      { code: "arrest_transporting_officer_not_matched", value: 1 },
      { code: "arrest_booking_officer_not_matched", value: 1 },
    ]);
  });

  it("names the link by the row the data context gives it, and builds the profile on the officer's row that started last", async () => {
    // The link of booking 1 is loaded on an earlier row of the officer.
    const manifest = await run(
      [arrest({ bookingNo: "1" }), arrest({ bookingNo: "2" })],
      async ({ entries }) => ({
        links: entries.map(({ booking }) => ({
          tcolePublicGuid: "2004",
          filledBy: "badge and name" as const,
          agencyPersonnelId: booking === "1" ? "ap-jones-earlier" : "ap-jones",
          currentAgencyPersonnelId: "ap-jones",
        })),
        badgeNumbers: [],
      }),
    );
    expect(Object.keys(records(manifest, "ArrestAgencyPersonnel"))).toEqual([
      "1|ap-jones-earlier|arresting",
      "2|ap-jones|arresting",
    ]);
    const profiles = records(manifest, "ArrestProfiles");
    expect(Object.keys(profiles)).toEqual(["ap-jones"]);
    expect(profiles["ap-jones"]!.spec).toMatchObject({
      coverage: { totalArrests: 2 },
    });
  });

  it("emits a partial update that sets only the badge number, named by the source's own ID of the officer's row", async () => {
    const manifest = await run(
      [arrest({})],
      linkArrestOfficers([
        { agencyPersonnelId: "ap-jones", badgeNumber: "1001" },
        { agencyPersonnelId: "ap-fowler", badgeNumber: "1002" },
      ]),
    );
    expect(records(manifest, "AgencyPersonnel")).toEqual({
      "ap-jones": {
        metadata: { action: "PATCH" },
        spec: { badge_number: "1001" },
      },
      "ap-fowler": {
        metadata: { action: "PATCH" },
        spec: { badge_number: "1002" },
      },
    });
    validRecords("AgencyPersonnel", records(manifest, "AgencyPersonnel"));
    // No badge number to set: the kind has no record.
    expect(records(await run([arrest({})]), "AgencyPersonnel")).toEqual({});
  });

  it("reports each agency finding once on the agency, with its count", async () => {
    const none = officers({ arresting: null });
    const manifest = await run([
      arrest({ bookingNo: "1", officers: none, charges: [] }),
      arrest({ bookingNo: "2", officers: none }),
      // No arresting officer; the assisting, the transporting and the booking
      // officer have no TCOLE ID.
      arrest({
        bookingNo: "3",
        officers: {
          arresting: null,
          assisting: officer("7", "KNOWN,NOBODY"),
          transporting: officer("7", "KNOWN,NOBODY"),
          booking: officer("C7", null),
        },
      }),
      arrest({
        bookingNo: "4",
        officers: officers({
          arresting: officer("7", "KNOWN,NOBODY"),
          transporting: officer("8", "OTHER,NOBODY"),
          booking: officer("C8", null),
        }),
      }),
      // An arresting badge with no name that has no TCOLE ID names an officer
      // who is not matched.
      arrest({
        bookingNo: "5",
        officers: officers({
          arresting: officer("9", null),
          booking: officer("C8", null),
        }),
      }),
      arrest({
        bookingNo: "6",
        fieldValues: fields({ District: [""] }),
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
    const finding = (code: string, value: number, message: string) => ({
      code,
      type: "warning",
      field: "arrests",
      value,
      message,
      source_namespace: "gov/irvingtx/arrests",
      source_record_id: "irving-police-department",
    });
    expect(records(manifest, "Agencies")).toEqual({
      "irving-police-department": {
        metadata: {
          action: "PATCH",
          selector: { name: "Irving Police Department" },
          defects: [
            finding(
              "arrest_without_beat",
              5,
              "No police beat is recorded for 5 of this agency's arrests.",
            ),
            finding(
              "arrest_without_neighborhood_income",
              6,
              "No neighborhood income is recorded for 6 of this agency's arrests.",
            ),
            finding(
              "arrest_without_district",
              1,
              "No district is recorded for 1 of this agency's arrests.",
            ),
            finding(
              "arrest_officer_not_identified",
              3,
              "The records for 3 of this agency's arrests do not name the arresting officer.",
            ),
            finding(
              "arrest_officer_not_matched",
              2,
              "The records for 2 of this agency's arrests name an arresting officer who is not matched to an officer on this agency's roster.",
            ),
            finding(
              "arrest_assisting_officer_not_matched",
              1,
              "The records for 1 of this agency's arrests name an assisting officer who is not matched to an officer on this agency's roster.",
            ),
            finding(
              "arrest_transporting_officer_not_matched",
              2,
              "The records for 2 of this agency's arrests name a transporting officer who is not matched to an officer on this agency's roster.",
            ),
            finding(
              "arrest_booking_officer_not_matched",
              3,
              "The records for 3 of this agency's arrests name a booking officer who is not matched to an officer on this agency's roster.",
            ),
            finding(
              "arrest_without_charge_records",
              2,
              "No charge record is linked to 2 of this agency's arrests.",
            ),
          ],
        },
        spec: {},
      },
    });
  });

  it("emits the agency record with no finding when every booking has a beat, a neighborhood income, a district, a matched officer and a charge record", async () => {
    const manifest = await run([
      arrest({
        enrichment: {
          beat: "1",
          beatStatus: "matched",
          incomeTract: "48113000100",
          income,
          incomeStatus: "matched",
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
        async () => {
          asked = true;
          return { links: [], badgeNumbers: [] };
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
