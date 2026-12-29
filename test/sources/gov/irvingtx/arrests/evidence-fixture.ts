import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";

const dirs: string[] = [];
/** Removes every folder `evidenceFixture` made. */
export async function removeEvidenceFixtures() {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true })));
}
const hash = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
/**
 * A workspace whose `gov/irvingtx/arrests/source` folder holds a small
 * evidence bundle that verifies: one booking of two rows, `123`, and with
 * `withNoMatch` a second, `456`. Every value is synthetic.
 */
export async function evidenceFixture(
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
