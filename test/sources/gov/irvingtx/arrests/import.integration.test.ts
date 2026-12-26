import { afterAll, beforeAll, expect, test } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../../../../cli/database/intake-postgres.js";
import { personnelResolver } from "../../../personnel-resolver.js";
import { addSourceFacades } from "../../../../../src/cli/import/artifacts/config.js";
import { DataContext } from "../../../../../src/cli/import/artifacts/data-context.js";
import { DatabaseMutations } from "../../../../../src/cli/import/artifacts/io/DatabaseMutations.js";
import { replayDatabaseMutations } from "../../../../../src/cli/replay/database-mutations/config.js";
import { createSourceNameToCanonicalIdLedger } from "../../../../../src/cli/state/source-name-to-canonical-id/index.js";
import { buildArtifactsEnvelope } from "../../../../../src/cli/transform/source-transform.js";
import type { NormalizedArrest } from "../../../../../sources/gov/irvingtx/arrests/arrest.js";
import { transform } from "../../../../../sources/gov/irvingtx/arrests/transform.js";

// The arrest records of `gov/irvingtx/arrests`, from the transform to database
// rows (import-arrest-records, design D1 to D3). Every value is synthetic.
const namespace = "gov/irvingtx/arrests";
let db: IntakeDatabase;
let root: string;

beforeAll(async () => {
  db = await startIntakeDatabase();
  root = await mkdtemp(path.join(tmpdir(), "irving-import-"));
  await db.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
    values
      ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
      ('lp-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
      ('lp-a','/tx/test-county/a-place/','place','A Place','lp-area','a-place',null);
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
    values ('agency-irving','Irving Police Department','A Place','TX','1 St','00001',1,1,'irving-police-department','lp-a');
    insert into public.personnel(id,first_name,slug)
    values ('p-1','Pat','p-1'), ('p-2','Sam','p-2');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,labels)
    values
      ('ap-1','agency-irving','p-1','Officer','[]'),
      ('ap-2','agency-irving','p-2','Officer','[]');
  `);
}, 180_000);

afterAll(async () => {
  await db?.stop();
});

const beat = {
  code: "A1",
  name: "Beat A1",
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
};

function arrest(
  bookingNo: string,
  officer: string,
  overrides: Partial<NormalizedArrest> = {},
): NormalizedArrest {
  const booking = bookingOf(bookingNo, officer, overrides);
  // Without `incidents`, the booking is on one row, with the booking's enrichment.
  return {
    incidents: [
      {
        incidentNumber: "200000012",
        bookingAddress: "1 EXAMPLE ST, A PLACE, TX 00001",
        arrestLocation: "100 EXAMPLE RD",
        enrichment: booking.enrichment,
      },
    ],
    ...booking,
  };
}

function bookingOf(
  bookingNo: string,
  officer: string,
  overrides: Partial<NormalizedArrest>,
): Omit<NormalizedArrest, "incidents"> & Partial<NormalizedArrest> {
  return {
    bookingNo,
    sourceRowCount: 1,
    fieldValues: {
      Report_No: ["200000001"],
      Arrest_Date: ["2024-01-02T00:00:00.000Z"],
      Arrest_Time: ["1899-12-30T13:45:00.000Z"],
      Arr_Officer_Badge: ["1001"],
      Arrest_Officer_Name: [officer],
      Booking_Name: ["EXAMPLE,PERSON"],
      Booking_Address: ["1 EXAMPLE ST, A PLACE, TX 00001"],
      "incident number": ["200000012", "200000011"],
      "booking date": ["2024-01-02T00:00:00.000Z"],
      "booking time": ["1899-12-30T14:10:00.000Z"],
      "arrest location": ["100 EXAMPLE RD"],
      District: ["A1"],
      "assisting officers": [""],
      "transporting officers": ["SYNTHETIC,DRIVER"],
      "booking officer": ["2002"],
    },
    officerNames: [officer],
    year: "2024",
    month: "2024-01",
    isoWeek: "2024-W01",
    dayOfWeek: "Tue",
    hour: "13",
    sourceDistrict: "A1",
    charges: [
      { code: "C1", offense: "SYNTHETIC CHARGE", level: "MA" },
      { code: "C1", offense: "SYNTHETIC CHARGE", level: "MA" },
    ],
    offenses: [
      { code: "O1", description: "SYNTHETIC OFFENSE", sourceOffenses: "1" },
    ],
    enrichment: {
      beat: "A1",
      beatStatus: "matched",
      incomeTract: "48113000100",
      income: {
        estimate: 250000,
        marginOfError: null,
        annotation: "250,000+",
        marginOfErrorAnnotation: "*****",
        topcoded: true,
      },
      incomeStatus: "matched",
      arrestGeocode: {
        latitude: 32.6,
        longitude: -96.6,
        method: "exact official full address",
        quality: "HIGH",
      },
      homePoint: { latitude: 32.5, longitude: -96.5 },
    },
    ...overrides,
  };
}

async function importArrests(arrests: NormalizedArrest[]) {
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
  // The source's own IDs of the agency and its officers (ADR 0023).
  const agencyId = await ledger.sourceIdFor(
    namespace,
    "Agency",
    "agency-irving",
  );
  const officers: Record<string, string> = {
    "OFFICER ONE": await ledger.sourceIdFor(
      namespace,
      "AgencyPersonnel",
      "ap-1",
    ),
    "OFFICER TWO": await ledger.sourceIdFor(
      namespace,
      "AgencyPersonnel",
      "ap-2",
    ),
  };
  const dir = await mkdtemp(path.join(root, "run-"));
  const jsonl = path.join(dir, "arrests-normalized.jsonl");
  await writeFile(jsonl, arrests.map((a) => JSON.stringify(a)).join("\n"));
  const provenance = path.join(dir, "analytics-provenance.json");
  await writeFile(
    provenance,
    JSON.stringify({
      beatBoundaries: [beat],
      provenance: { income: { vintage: "ACS2024_Current" } },
      audit: {},
    }),
  );
  const manifest = await transform({
    paths: [jsonl, provenance],
    readXlsx: (() => {
      throw new Error("unused");
    }) as never,
    state: dir,
    emit: async () => {},
    env: {},
    data: {
      resolveAgency: async () => ({ agencyId }),
      resolvePersonnel: personnelResolver(({ agencyIds, text }) => {
        expect(agencyIds).toEqual([agencyId]);
        return officers[text];
      }),
    },
  });
  // The arrest record kinds only: the two aggregate kinds are not under test.
  manifest.artifacts = manifest.artifacts.filter(
    ({ kind }) => kind !== "ArrestProfiles" && kind !== "AgencyArrestProfiles",
  );
  const context = new DataContext({
    client: { connect: async () => {}, end: async () => {}, query: db.query },
    ledger,
    commandName: "irving-arrests",
    validationDate: new Date("2026-12-26"),
  });
  addSourceFacades(
    context,
    buildArtifactsEnvelope(namespace, "test", manifest),
  );
  const plan = await context.toDatabaseMutations({
    namespace: "test",
    name: "irving-arrests",
  });
  const { path: file } = await DatabaseMutations.write(
    await mkdtemp(path.join(root, "plan-")),
    plan,
  );
  const result = await replayDatabaseMutations({
    databaseMutationsPath: file,
    env: { DATABASE_URL: db.connectionString },
  });
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
  return plan;
}

const rows = async (sql: string) => (await db.query(sql)).rows;

// A booking on two rows: two incidents with different home addresses and
// arrest locations. The first is placed in a beat and a tract; the second is not.
const twoIncidents = {
  sourceRowCount: 2,
  incidents: [
    arrest("1000001", "OFFICER ONE").incidents[0]!,
    {
      incidentNumber: "",
      bookingAddress: "2 OTHER ST, A PLACE, TX 00001",
      arrestLocation: "EXAMPLE RD/OTHER RD",
      enrichment: {
        beat: null,
        beatStatus: "missing_geocode_evidence",
        incomeTract: null,
        income: null,
        incomeStatus: "geocoder_no_match",
        arrestGeocode: null,
        homePoint: null,
      },
    },
  ],
};
const agencyAnnotations = () =>
  rows(
    "select id, subject_kind, agency_id, field, value, message, status from public.data_annotation where subject_id = 'agency-irving' and source_namespace = 'gov/irvingtx/arrests' order by message",
  );

test("the transform's records become arrest rows with their incidents, charges, offenses and officer links", async () => {
  await importArrests([
    arrest("1000001", "OFFICER ONE", twoIncidents),
    arrest("1000002", "OFFICER TWO", { charges: [], offenses: [] }),
    arrest("1000003", "NOBODY KNOWN", {
      charges: [],
      offenses: [],
      enrichment: {
        beat: null,
        beatStatus: "missing_arrest_location",
        incomeTract: null,
        income: null,
        incomeStatus: "missing_residential_address",
        arrestGeocode: null,
        homePoint: null,
      },
    }),
  ]);
  expect(
    await rows(
      `select a.booking_number, a.agency_id, a.arrestee_name, a.arrest_date::text,
              a.arrest_time::text, a.source_district,
              a.source_row_count, a.report_no, a.arr_officer_badge, a.arrest_officer_name,
              a.booking_date::text, a.booking_time::text, a.assisting_officers,
              a.transporting_officers, a.booking_officer
         from public.arrest a
        order by a.booking_number`,
    ),
  ).toMatchObject([
    {
      booking_number: "1000001",
      agency_id: "agency-irving",
      arrestee_name: "EXAMPLE,PERSON",
      arrest_date: "2024-01-02",
      arrest_time: "13:45:00",
      source_district: "A1",
      source_row_count: 2,
      report_no: "200000001",
      arr_officer_badge: "1001",
      arrest_officer_name: "OFFICER ONE",
      booking_date: "2024-01-02",
      booking_time: "14:10:00",
      assisting_officers: null,
      transporting_officers: "SYNTHETIC,DRIVER",
      booking_officer: "2002",
    },
    { booking_number: "1000002" },
    { booking_number: "1000003" },
  ]);
  // Each row of a booking is an incident with its own number, address,
  // location and beat, in source order.
  expect(
    await rows(
      `select a.booking_number, i.source_ordinal, i.incident_number, i.arrestee_home_address,
              i.arrestee_home_latitude, i.residential_tract_geoid, i.arrest_location,
              i.arrest_latitude, i.arrest_geocode_quality, b.code as beat, i.beat_status,
              i.income_status
         from public.arrest_incident i
         join public.arrest a on a.id = i.arrest_id
         left join public.police_beat b on b.id = i.police_beat_id
        order by a.booking_number, i.source_ordinal`,
    ),
  ).toEqual([
    {
      booking_number: "1000001",
      source_ordinal: 1,
      incident_number: "200000012",
      arrestee_home_address: "1 EXAMPLE ST, A PLACE, TX 00001",
      arrestee_home_latitude: 32.5,
      residential_tract_geoid: "48113000100",
      arrest_location: "100 EXAMPLE RD",
      arrest_latitude: 32.6,
      arrest_geocode_quality: "HIGH",
      beat: "A1",
      beat_status: "matched",
      income_status: "matched",
    },
    {
      booking_number: "1000001",
      source_ordinal: 2,
      incident_number: null,
      arrestee_home_address: "2 OTHER ST, A PLACE, TX 00001",
      arrestee_home_latitude: null,
      residential_tract_geoid: null,
      arrest_location: "EXAMPLE RD/OTHER RD",
      arrest_latitude: null,
      arrest_geocode_quality: null,
      beat: null,
      beat_status: "missing_geocode_evidence",
      income_status: "geocoder_no_match",
    },
    {
      booking_number: "1000002",
      source_ordinal: 1,
      incident_number: "200000012",
      arrestee_home_address: "1 EXAMPLE ST, A PLACE, TX 00001",
      arrestee_home_latitude: 32.5,
      residential_tract_geoid: "48113000100",
      arrest_location: "100 EXAMPLE RD",
      arrest_latitude: 32.6,
      arrest_geocode_quality: "HIGH",
      beat: "A1",
      beat_status: "matched",
      income_status: "matched",
    },
    {
      booking_number: "1000003",
      source_ordinal: 1,
      incident_number: "200000012",
      arrestee_home_address: "1 EXAMPLE ST, A PLACE, TX 00001",
      arrestee_home_latitude: null,
      residential_tract_geoid: null,
      arrest_location: "100 EXAMPLE RD",
      arrest_latitude: null,
      arrest_geocode_quality: null,
      beat: null,
      beat_status: "missing_arrest_location",
      income_status: "missing_residential_address",
    },
  ]);
  expect(
    await rows(
      "select a.booking_number, c.charge_code, c.source_ordinal from public.arrest_charge c join public.arrest a on a.id = c.arrest_id order by 1, 3",
    ),
  ).toEqual([
    { booking_number: "1000001", charge_code: "C1", source_ordinal: 1 },
    { booking_number: "1000001", charge_code: "C1", source_ordinal: 2 },
  ]);
  expect(
    await rows(
      "select a.booking_number, o.offense_code, o.source_ordinal from public.arrest_offense o join public.arrest a on a.id = o.arrest_id",
    ),
  ).toEqual([
    { booking_number: "1000001", offense_code: "O1", source_ordinal: 1 },
  ]);
  expect(
    await rows(
      "select a.booking_number, l.agency_personnel_id, l.source_officer_name from public.arrest_agency_personnel l join public.arrest a on a.id = l.arrest_id order by 1",
    ),
  ).toEqual([
    {
      booking_number: "1000001",
      agency_personnel_id: "ap-1",
      source_officer_name: "OFFICER ONE",
    },
    {
      booking_number: "1000002",
      agency_personnel_id: "ap-2",
      source_officer_name: "OFFICER TWO",
    },
  ]);
  expect(
    await rows(
      "select agency_id, code, name from public.police_beat order by code",
    ),
  ).toEqual([{ agency_id: "agency-irving", code: "A1", name: "Beat A1" }]);
  expect(
    await rows(
      "select tract_geoid, estimate, topcoded, vintage from public.census_tract_household_income",
    ),
  ).toEqual([
    {
      tract_geoid: "48113000100",
      estimate: 250000,
      topcoded: true,
      vintage: "ACS2024_Current",
    },
  ]);
  // The agency's own row is not changed by the record that carries the findings.
  expect(
    await rows(
      "select name, slug from public.agency where id = 'agency-irving'",
    ),
  ).toEqual([
    { name: "Irving Police Department", slug: "irving-police-department" },
  ]);
});

test("each agency finding is one annotation on the agency with its count; a changed count keeps the ID, and a count of zero resolves it", async () => {
  const first = await agencyAnnotations();
  expect(first).toMatchObject([
    {
      subject_kind: "Agency",
      agency_id: "agency-irving",
      field: "arrests",
      value: 2,
      message: "No charge record is linked to 2 of this agency's arrests.",
      status: "active",
    },
    {
      subject_kind: "Agency",
      agency_id: "agency-irving",
      field: "arrests",
      value: 1,
      message: "No police beat is recorded for 1 of this agency's arrests.",
      status: "active",
    },
    {
      subject_kind: "Agency",
      agency_id: "agency-irving",
      field: "arrests",
      value: 1,
      message:
        "The records for 1 of this agency's arrests name an arresting officer who is not matched to an officer on this agency's roster.",
      status: "active",
    },
  ]);

  const noBeat = {
    beat: null,
    beatStatus: "missing_arrest_location",
    incomeTract: null,
    income: null,
    incomeStatus: "missing_residential_address",
    arrestGeocode: null,
    homePoint: null,
  };
  await importArrests([
    arrest("1000001", "OFFICER ONE", {
      ...twoIncidents,
      charges: [],
      offenses: [],
    }),
    arrest("1000002", "OFFICER TWO", {
      charges: [],
      offenses: [],
      enrichment: noBeat,
    }),
    arrest("1000003", "OFFICER ONE", {
      charges: [],
      offenses: [],
      enrichment: noBeat,
    }),
  ]);
  expect(await agencyAnnotations()).toMatchObject([
    {
      id: first[0]!.id,
      value: 3,
      message: "No charge record is linked to 3 of this agency's arrests.",
      status: "active",
    },
    {
      id: first[1]!.id,
      value: 2,
      message: "No police beat is recorded for 2 of this agency's arrests.",
      status: "active",
    },
    { id: first[2]!.id, status: "resolved" },
  ]);

  // Every booking has a charge record again: the finding is resolved.
  await importArrests([
    arrest("1000001", "OFFICER ONE", twoIncidents),
    arrest("1000002", "OFFICER TWO", { enrichment: noBeat }),
    arrest("1000003", "OFFICER ONE", { enrichment: noBeat }),
  ]);
  expect(await agencyAnnotations()).toMatchObject([
    { id: first[0]!.id, status: "resolved" },
    { id: first[1]!.id, value: 2, status: "active" },
    { id: first[2]!.id, status: "resolved" },
  ]);
  expect(
    await rows(
      "select count(*)::int as arrests from public.arrest where agency_id = 'agency-irving'",
    ),
  ).toEqual([{ arrests: 3 }]);
});

test("a repeated import of the same bookings writes nothing", async () => {
  const noBeat = {
    beat: null,
    beatStatus: "missing_arrest_location",
    incomeTract: null,
    income: null,
    incomeStatus: "missing_residential_address",
    arrestGeocode: null,
    homePoint: null,
  };
  const plan = await importArrests([
    arrest("1000001", "OFFICER ONE", twoIncidents),
    arrest("1000002", "OFFICER TWO", { enrichment: noBeat }),
    arrest("1000003", "OFFICER ONE", { enrichment: noBeat }),
  ]);
  expect(plan.spec.mutations).toEqual([]);
});
