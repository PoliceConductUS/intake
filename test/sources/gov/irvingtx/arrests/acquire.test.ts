import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { afterEach, describe, expect, it } from "vitest";
import { acquire } from "../../../../../sources/gov/irvingtx/arrests/acquire.js";
import type { NormalizedArrest } from "../../../../../sources/gov/irvingtx/arrests/arrest.js";
import { unusedServiceClients } from "../../../../shared/services/harness.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true })));
});
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
async function fixture(
  withNoMatch = false,
  withApartment = false,
  rawWhitespace = false,
) {
  const homeAddress = withApartment
    ? "1 MAIN ST, APT 2, IRVING, TX"
    : "1 MAIN ST, IRVING, TX";
  const workspace = await mkdtemp(path.join(tmpdir(), "irving-acquire-"));
  dirs.push(workspace);
  const input = path.join(workspace, "gov/irvingtx/arrests", "source");
  const geo = path.join(input, "geography");
  await mkdir(geo, { recursive: true });
  const workbook = new ExcelJS.Workbook();
  const arrests = workbook.addWorksheet("Arrest Data");
  // The workbook's 16 Arrest Data columns, in its order. Every value is synthetic.
  arrests.addRow([
    "Report_No",
    "Arrest_Date",
    "Arrest_Time",
    "Arr_Officer_Badge",
    "Arrest_Officer_Name",
    "Booking_No",
    "Booking_Name",
    "Booking_Address",
    "incident number",
    "booking date",
    "booking time",
    "arrest location",
    "District",
    "assisting officers",
    "transporting officers",
    "booking officer",
  ]);
  const arrestRow = (
    booking: string,
    date: string,
    address: string,
    incident: string,
  ) => [
    "200000001",
    date,
    "12:00",
    "1001",
    "OFFICER ONE",
    booking,
    "EXAMPLE,PERSON",
    address,
    incident,
    date,
    "12:30",
    "2 MAIN ST",
    "3",
    "NULL",
    "OFFICER TWO #2002",
    "2002",
  ];
  arrests.addRow(arrestRow("123", "2020-01-01", homeAddress, "200000011"));
  arrests.addRow(arrestRow("123", "2020-01-01", homeAddress, "200000012"));
  if (withNoMatch)
    arrests.addRow(
      arrestRow("456", "2020-01-02", "3 MAIN ST, IRVING, TX", "NULL"),
    );
  const charges = workbook.addWorksheet("Charges");
  charges.addRow(["Booking_No", "Charge", "Charge_Literal", "Level"]);
  charges.addRow(["123", "A", "FIRST", "MC"]);
  charges.addRow(["123", "A", "FIRST", "MC"]);
  charges.addRow(["123", "B", "SECOND", "MB"]);
  if (rawWhitespace) charges.addRow(["123", "A", "FIRST ", "MC"]);
  const offenses = workbook.addWorksheet("Offenses");
  offenses.addRow(["Booking_No", "Offense", "Description", "Offenses"]);
  offenses.addRow(["123", "X", "DESCRIPTION", "1"]);
  await workbook.xlsx.writeFile(path.join(input, "arrests.xlsx"));
  const sourceHash = hash(await readFile(path.join(input, "arrests.xlsx")));
  const audit = new ExcelJS.Workbook();
  const sheet = audit.addWorksheet("Beat Location Audit");
  sheet.getRow(4).values = [
    "arrest location",
    "Latitude",
    "Longitude",
    "Geocode_Method",
    "Geocode_Quality",
  ];
  sheet.addRow(["2 MAIN ST", 1, 1, "address_point", "HIGH"]);
  const method = audit.addWorksheet("Sources & Method");
  method.addRow(["SHA256", sourceHash]);
  await audit.xlsx.writeFile(path.join(geo, "arrest-location-audit.xlsx"));
  const auditCsv =
    "arrest location,Latitude,Longitude,Geocode_Method,Geocode_Quality\n2 MAIN ST,1,1,address_point,HIGH\n";
  await writeFile(path.join(geo, "arrest-location-audit.csv"), auditCsv);
  const addressId = hash(homeAddress).slice(0, 24);
  const json = async (name: string, value: unknown) =>
    writeFile(path.join(geo, name), JSON.stringify(value));
  const noMatchId = hash("3 MAIN ST, IRVING, TX").slice(0, 24);
  await json("address-tract-map.json", {
    ...(withNoMatch ? { [noMatchId]: { status: "geocoder_no_match" } } : {}),
    [addressId]: { status: "matched", quality: "Exact", geoid: "48113000100" },
  });
  await json("acs2024-state-48.json", [
    [
      "NAME",
      "B19013_001E",
      "B19013_001M",
      "B19013_001EA",
      "B19013_001MA",
      "state",
      "county",
      "tract",
    ],
    ["Tract", "45000", "1500", null, null, "48", "113", "000100"],
  ]);
  await json("income-receipt.json", {
    dataset: "2024/acs/acs5",
    estimatePeriod: "2020–2024",
    dollars: "2024 inflation-adjusted dollars",
    table: "B19013",
    benchmark: "Public_AR_Current",
    vintage: "ACS2024_Current",
    retrievedAt: "2026-09-28T20:45:28Z",
  });
  const shapes = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { Name: "21", Code: "21", BattalionC: "PD1", IsActive: 1 },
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
  };
  await json("beat-polygons.geojson", shapes);
  await json("beat-receipt.json", {
    sha256: hash(JSON.stringify(shapes)),
    url: "https://example.test/beats",
    featureCount: 1,
  });
  await json("acquisition-receipt.json", {
    sourceWorkbookSha256: sourceHash,
    incomeSourceWorkbookSha256: sourceHash,
    arrestLocationAuditSha256: hash(
      await readFile(path.join(geo, "arrest-location-audit.xlsx")),
    ),
    arrestLocationCsvSha256: hash(auditCsv),
    arrestLocationAuditSourceWorkbookSha256: sourceHash,
    arrestLocationAuditSheet: "Beat Location Audit",
    arrestLocationAuditHeaderRow: 4,
    arrestLocationAuditRows: 1,
    arrestLocationAuditCsvConversion: "Test fixture CSV",
    addressPointService: "https://example.test/addresses",
  });
  await writeFile(
    path.join(geo, "geocode-acs2024-01-input.csv"),
    `${addressId},${withApartment ? '"1 MAIN ST, APT 2"' : "1 MAIN ST"},IRVING,TX,\n` +
      (withNoMatch ? `${noMatchId},3 MAIN ST,IRVING,TX,\n` : ""),
  );
  await writeFile(
    path.join(geo, "geocode-acs2024-01-output.csv"),
    `${addressId},"1 MAIN ST, IRVING, TX",Match,Exact,"1 MAIN ST, IRVING, TX, 75060","1.25,1.5",1,L,48,113,000100,1000\n` +
      (withNoMatch ? `${noMatchId},"3 MAIN ST, IRVING, TX",No_Match\n` : ""),
  );
  return { workspace, input, geo, output: path.join(workspace, "output") };
}
describe("Irving complete acquisition", () => {
  it("preserves supplied charge literal whitespace instead of collapsing distinct source tuples", async () => {
    const f = await fixture(false, false, true);
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: f.output,
      state: f.workspace,
      env: { INTAKE_WORKSPACE: f.workspace },
      data: {} as never,
    });
    const rows = (
      await readFile(path.join(f.output, "arrests-normalized.jsonl"), "utf8")
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(rows[0].charges).toHaveLength(4);
    expect(rows[0].charges[3].offense).toBe("FIRST ");
  });
  it("validates source street addresses containing an apartment comma", async () => {
    const f = await fixture(false, true);
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: f.output,
      state: f.workspace,
      env: { INTAKE_WORKSPACE: f.workspace },
      data: {} as never,
    });
    const rows = (
      await readFile(path.join(f.output, "arrests-normalized.jsonl"), "utf8")
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(rows[0].enrichment.incomeTract).toBe("48113000100");
  });
  it("reads the actual mixed-width Census match and no-match response format", async () => {
    const f = await fixture(true);
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: f.output,
      state: f.workspace,
      env: { INTAKE_WORKSPACE: f.workspace },
      data: {} as never,
    });
    const rows = (
      await readFile(path.join(f.output, "arrests-normalized.jsonl"), "utf8")
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(rows).toHaveLength(2);
    expect(rows[1].enrichment.incomeStatus).toBe("geocoder_no_match");
  });
  it("retains every charge row, groups bookings, enriches geography and snapshots raw evidence", async () => {
    const f = await fixture();
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: f.output,
      state: path.join(f.workspace, "state"),
      env: { INTAKE_WORKSPACE: f.workspace },
      data: {} as never,
    });
    const records = (
      await readFile(path.join(f.output, "arrests-normalized.jsonl"), "utf8")
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records).toHaveLength(1);
    expect(records[0].sourceRowCount).toBe(2);
    expect(records[0].charges).toEqual([
      { code: "A", offense: "FIRST", level: "MC" },
      { code: "A", offense: "FIRST", level: "MC" },
      { code: "B", offense: "SECOND", level: "MB" },
    ]);
    expect(records[0].enrichment).toMatchObject({
      beat: "21",
      incomeTract: "48113000100",
      income: { estimate: 45000, marginOfError: 1500 },
    });
    expect(records[0].enrichment).toMatchObject({
      arrestGeocode: {
        latitude: 1,
        longitude: 1,
        method: "address_point",
        quality: "HIGH",
      },
      homePoint: { latitude: 1.5, longitude: 1.25 },
    });
    expect(records[0].fieldValues).toEqual({
      Report_No: ["200000001"],
      Arrest_Date: ["2020-01-01"],
      Arrest_Time: ["12:00"],
      Arr_Officer_Badge: ["1001"],
      Arrest_Officer_Name: ["OFFICER ONE"],
      Booking_Name: ["EXAMPLE,PERSON"],
      Booking_Address: ["1 MAIN ST, IRVING, TX"],
      "incident number": ["200000011", "200000012"],
      "booking date": ["2020-01-01"],
      "booking time": ["12:30"],
      "arrest location": ["2 MAIN ST"],
      District: ["3"],
      "assisting officers": [""],
      "transporting officers": ["OFFICER TWO #2002"],
      "booking officer": ["2002"],
    });
    // Each row of the booking is an incident, placed on its own.
    expect(records[0].incidents).toMatchObject([
      {
        incidentNumber: "200000011",
        bookingAddress: "1 MAIN ST, IRVING, TX",
        arrestLocation: "2 MAIN ST",
        enrichment: { beat: "21", incomeTract: "48113000100" },
      },
      {
        incidentNumber: "200000012",
        bookingAddress: "1 MAIN ST, IRVING, TX",
        arrestLocation: "2 MAIN ST",
        enrichment: { beat: "21", incomeTract: "48113000100" },
      },
    ]);
    expect(
      await readFile(path.join(f.output, "evidence", "arrests.xlsx")),
    ).toEqual(await readFile(path.join(f.input, "arrests.xlsx")));
    const provenance = JSON.parse(
      await readFile(path.join(f.output, "analytics-provenance.json"), "utf8"),
    );
    expect(provenance.beatBoundaries).toMatchObject([
      { code: "21", name: "21", geometry: { type: "Polygon" } },
    ]);
    expect(provenance.audit.sourceChargeRows).toBe(3);
    expect(provenance.provenance.workbook.name).toBe("arrests.xlsx");
    expect(JSON.stringify(provenance)).not.toContain("1 MAIN ST");
    expect(JSON.stringify(provenance)).not.toContain(f.workspace);
  });
  describe("the placed TCOLE ID file", () => {
    const HEADER = "booking_no,role,badge,name,tcole_public_guid,filled_by";
    const run = async (f: Awaited<ReturnType<typeof fixture>>) => {
      await acquire({
        clients: unusedServiceClients(),
        sourceDir: f.output,
        state: path.join(f.workspace, "state"),
        env: { INTAKE_WORKSPACE: f.workspace },
        data: {} as never,
      });
      return (
        await readFile(path.join(f.output, "arrests-normalized.jsonl"), "utf8")
      )
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as NormalizedArrest);
    };
    // The file is read from the folder `arrests.xlsx` is read from.
    const place = (f: Awaited<ReturnType<typeof fixture>>, rows: string[]) =>
      writeFile(
        path.join(f.input, "arrest-officer-tcole-ids.csv"),
        [HEADER, ...rows].join("\n") + "\n",
      );

    it("gives no officer a TCOLE ID with no placed file", async () => {
      const [booking] = await run(await fixture());
      expect(booking!.officers).toEqual({
        arresting: {
          badge: "1001",
          name: "OFFICER ONE",
          tcolePublicGuid: null,
        },
        assisting: null,
        transporting: {
          badge: "2002",
          name: "OFFICER TWO",
          tcolePublicGuid: null,
        },
        booking: { badge: "2002", name: null, tcolePublicGuid: null },
      });
    });

    it("puts each tcole_public_guid on the officer of that booking and role, keeps the file as evidence, and leaves the workbook's bytes unchanged", async () => {
      const f = await fixture();
      const workbook = await readFile(path.join(f.input, "arrests.xlsx"));
      await place(f, [
        "123,arresting,1001,OFFICER ONE,1609464,",
        "123,booking,2002,,1551153,file",
      ]);
      const [booking] = await run(f);
      expect(booking!.officers).toEqual({
        arresting: {
          badge: "1001",
          name: "OFFICER ONE",
          tcolePublicGuid: "1609464",
        },
        assisting: null,
        transporting: {
          badge: "2002",
          name: "OFFICER TWO",
          tcolePublicGuid: null,
        },
        booking: { badge: "2002", name: null, tcolePublicGuid: "1551153" },
      });
      expect(await readFile(path.join(f.input, "arrests.xlsx"))).toEqual(
        workbook,
      );
      expect(
        await readFile(
          path.join(f.output, "evidence", "arrest-officer-tcole-ids.csv"),
          "utf8",
        ),
      ).toBe(
        await readFile(
          path.join(f.input, "arrest-officer-tcole-ids.csv"),
          "utf8",
        ),
      );
    });

    it("accepts a file that the transform wrote as it is: every officer, a name with a comma in quotes, and rows with no TCOLE ID", async () => {
      const f = await fixture(true);
      await place(f, [
        "123,arresting,1001,OFFICER ONE,1609464,name alone",
        '123,transporting,2002,"OFFICER TWO",,',
        "123,booking,2002,,,",
        "456,arresting,1001,OFFICER ONE,1609464,name alone",
        "456,transporting,2002,OFFICER TWO,1551153,saved name match",
        "456,booking,2002,,,",
      ]);
      const bookings = await run(f);
      expect(
        bookings.map(({ officers }) => [
          officers.arresting?.tcolePublicGuid,
          officers.transporting?.tcolePublicGuid,
          officers.booking?.tcolePublicGuid,
        ]),
      ).toEqual([
        ["1609464", null, null],
        ["1609464", "1551153", null],
      ]);
    });

    it.each([
      [
        "a booking the workbook does not have",
        ["999,arresting,1001,OFFICER ONE,1609464,"],
        'arrest-officer-tcole-ids.csv row 2: the workbook has no "arresting" officer for booking "999".',
      ],
      [
        "a role the booking does not have",
        [
          "123,arresting,1001,OFFICER ONE,,",
          "123,assisting,1001,OFFICER ONE,1609464,",
        ],
        'arrest-officer-tcole-ids.csv row 3: the workbook has no "assisting" officer for booking "123".',
      ],
      [
        "a role that is none of the four",
        ["123,driving,2002,OFFICER TWO,1609464,"],
        'arrest-officer-tcole-ids.csv row 2: the workbook has no "driving" officer for booking "123".',
      ],
      [
        "two rows for one booking and role",
        [
          "123,arresting,1001,OFFICER ONE,1609464,",
          "123,booking,2002,,,",
          "123,arresting,1001,OFFICER ONE,1551153,",
        ],
        'arrest-officer-tcole-ids.csv row 4: booking "123" and role "arresting" are on row 2 too.',
      ],
      [
        "a badge that is not the workbook's",
        ["123,arresting,1002,OFFICER ONE,1609464,"],
        'arrest-officer-tcole-ids.csv row 2: the badge "1002" is not the workbook\'s "1001".',
      ],
      [
        "a name that is not the workbook's",
        ["123,arresting,1001,OFFICER 1,1609464,"],
        'arrest-officer-tcole-ids.csv row 2: the name "OFFICER 1" is not the workbook\'s "OFFICER ONE".',
      ],
      [
        "a name on a booking officer",
        ["123,booking,2002,OFFICER TWO,1609464,"],
        'arrest-officer-tcole-ids.csv row 2: the name "OFFICER TWO" is not the workbook\'s "".',
      ],
      [
        "a tcole_public_guid that is not a number",
        ["123,arresting,1001,OFFICER ONE,16O9464,"],
        'arrest-officer-tcole-ids.csv row 2: the tcole_public_guid "16O9464" is not a number.',
      ],
    ])("stops on %s, naming the row", async (_case, rows, message) => {
      const f = await fixture();
      await place(f, rows);
      await expect(run(f)).rejects.toThrow(`gov/irvingtx/arrests: ${message}`);
    });

    it("stops on a file that lacks a column", async () => {
      const f = await fixture();
      await writeFile(
        path.join(f.input, "arrest-officer-tcole-ids.csv"),
        "booking_no,role,badge,name\n123,arresting,1001,OFFICER ONE\n",
      );
      await expect(run(f)).rejects.toThrow(
        "gov/irvingtx/arrests: arrest-officer-tcole-ids.csv row 2: it has no tcole_public_guid.",
      );
    });
  });
  it("rejects income evidence from a different original workbook", async () => {
    const f = await fixture();
    const receipt = JSON.parse(
      await readFile(path.join(f.geo, "acquisition-receipt.json"), "utf8"),
    );
    receipt.incomeSourceWorkbookSha256 = "0".repeat(64);
    await writeFile(
      path.join(f.geo, "acquisition-receipt.json"),
      JSON.stringify(receipt),
    );
    await expect(
      acquire({
        clients: unusedServiceClients(),
        sourceDir: f.output,
        state: f.workspace,
        env: { INTAKE_WORKSPACE: f.workspace },
        data: {} as never,
      }),
    ).rejects.toThrow(/income.*workbook/i);
  });
  it("rejects a cached tract unsupported by the raw geocoder response", async () => {
    const f = await fixture();
    const file = path.join(f.geo, "address-tract-map.json");
    const mapping = JSON.parse(await readFile(file, "utf8"));
    for (const value of Object.values(mapping) as { geoid: string }[])
      value.geoid = "48113999999";
    await writeFile(file, JSON.stringify(mapping));
    await expect(
      acquire({
        clients: unusedServiceClients(),
        sourceDir: f.output,
        state: f.workspace,
        env: { INTAKE_WORKSPACE: f.workspace },
        data: {} as never,
      }),
    ).rejects.toThrow(/geocoder.*tract/i);
  });
});
