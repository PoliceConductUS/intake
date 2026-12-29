import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { acquire } from "../../../../../sources/gov/irvingtx/arrests/acquire.js";
import { readEvidence } from "../../../../../sources/gov/irvingtx/arrests/evidence.js";
import { evidenceFixture, removeEvidenceFixtures } from "./evidence-fixture.js";
import { unusedServiceClients } from "../../../../shared/services/harness.js";

afterEach(removeEvidenceFixtures);
const fixture = evidenceFixture;
type Fixture = Awaited<ReturnType<typeof fixture>>;
const acquired = (f: Fixture) =>
  acquire({
    clients: unusedServiceClients(),
    sourceDir: f.output,
    state: path.join(f.workspace, "state"),
    env: { INTAKE_WORKSPACE: f.workspace },
    data: {} as never,
  });
// The normalized bookings the transform computes from the acquisition.
const bookingsOf = async (f: Fixture) => {
  await acquired(f);
  return (await readEvidence(path.join(f.output, "evidence"))).arrests;
};
describe("Irving complete acquisition", () => {
  it("preserves supplied charge literal whitespace instead of collapsing distinct source tuples", async () => {
    const f = await fixture(false, false, true);
    const rows = await bookingsOf(f);
    expect(rows[0].charges).toHaveLength(4);
    expect(rows[0].charges[3].offense).toBe("FIRST ");
  });
  it("validates source street addresses containing an apartment comma", async () => {
    const f = await fixture(false, true);
    const rows = await bookingsOf(f);
    expect(rows[0].enrichment.incomeTract).toBe("48113000100");
  });
  it("reads the actual mixed-width Census match and no-match response format", async () => {
    const f = await fixture(true);
    const rows = await bookingsOf(f);
    expect(rows).toHaveLength(2);
    expect(rows[1].enrichment.incomeStatus).toBe("geocoder_no_match");
  });
  it("retains every charge row, groups bookings, enriches geography and snapshots raw evidence", async () => {
    const f = await fixture();
    const records = await bookingsOf(f);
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
    // An acquisition holds only what was acquired.
    expect(await readdir(f.output)).toEqual(["evidence"]);
    const { provenance, beatBoundaries, audit } = await readEvidence(
      path.join(f.output, "evidence"),
    );
    expect(beatBoundaries).toMatchObject([
      { code: "21", name: "21", geometry: { type: "Polygon" } },
    ]);
    expect(audit).toMatchObject({ sourceChargeRows: 3 });
    expect(provenance.workbook.name).toBe("arrests.xlsx");
    expect(JSON.stringify(provenance)).not.toContain("1 MAIN ST");
    expect(JSON.stringify(provenance)).not.toContain(f.workspace);
  });
  describe("the placed TCOLE ID file", () => {
    const HEADER = "booking_no,role,badge,name,tcole_public_guid,filled_by";
    const run = bookingsOf;
    // The file is read from the folder `arrests.xlsx` is read from.
    const place = (f: Fixture, rows: string[]) =>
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
    await expect(acquired(f)).rejects.toThrow(/income.*workbook/i);
  });
  it("rejects a cached tract unsupported by the raw geocoder response", async () => {
    const f = await fixture();
    const file = path.join(f.geo, "address-tract-map.json");
    const mapping = JSON.parse(await readFile(file, "utf8"));
    for (const value of Object.values(mapping) as { geoid: string }[])
      value.geoid = "48113999999";
    await writeFile(file, JSON.stringify(mapping));
    await expect(acquired(f)).rejects.toThrow(/geocoder.*tract/i);
  });
});
