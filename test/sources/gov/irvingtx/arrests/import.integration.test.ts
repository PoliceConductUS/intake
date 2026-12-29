import { afterAll, beforeAll, expect, test } from "vitest";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../../../../cli/database/intake-postgres.js";
import { addSourceFacades } from "../../../../../src/cli/import/artifacts/config.js";
import { DataContext } from "../../../../../src/cli/import/artifacts/data-context.js";
import { DatabaseMutations } from "../../../../../src/cli/import/artifacts/io/DatabaseMutations.js";
import { replayDatabaseMutations } from "../../../../../src/cli/replay/database-mutations/config.js";
import { createSourceNameToCanonicalIdLedger } from "../../../../../src/cli/state/source-name-to-canonical-id/index.js";
import { transformSource } from "../../../../../src/cli/transform/index.js";
import { buildArtifactsEnvelope } from "../../../../../src/cli/transform/source-transform.js";
import { Artifacts } from "../../../../../src/shared/io/Artifacts.js";
import type {
  BookingOfficer,
  NormalizedArrest,
} from "../../../../../sources/gov/irvingtx/arrests/arrest.js";
import { source } from "../../../../../sources/gov/irvingtx/arrests/intake.source.js";
import { applyTcoleIdFile } from "../../../../../sources/gov/irvingtx/arrests/tcole-id-file.js";
import { transform } from "../../../../../sources/gov/irvingtx/arrests/transform.js";

// The arrest records of `gov/irvingtx/arrests`, from the transform command to
// database rows (import-arrest-records, design D1 to D3; link-arrests-by-badge,
// decisions 2, 3 and 5). Every value is synthetic.
const namespace = "gov/irvingtx/arrests";
const TCOLE = "gov/texas/tcole";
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
    insert into public.personnel(id,first_name,last_name,slug,data_source_values)
    values
      ('p-1','Pat','One','p-1','{"first_name":{"value":"Pat","effective_value":"Pat","source_namespace":"gov/texas/tcole","source_record_id":"900001"}}'),
      ('p-2','Sam','Two','p-2','{"first_name":{"value":"Sam","effective_value":"Sam","source_namespace":"gov/texas/tcole","source_record_id":"900002"}}');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,labels)
    values
      ('ap-1','agency-irving','p-1','Officer','2015-01-01','[]'),
      ('ap-2','agency-irving','p-2','Officer','2015-01-01','[]');
  `);
  // The TCOLE roster's `Personnel` record of each person: its `PUBLIC_GUID`.
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
  await ledger.findOrCreate(TCOLE, "Personnel", "900001", async () => "p-1");
  await ledger.findOrCreate(TCOLE, "Personnel", "900002", async () => "p-2");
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

const officer = (
  badge: string,
  name: string | null,
  tcolePublicGuid: string | null = null,
): BookingOfficer => ({ badge, name, tcolePublicGuid });
// The arresting officer of a booking by name: the badge the name has in this
// file. KNOWN,NOBODY is on no roster.
const BADGES: Record<string, string> = {
  "ONE,PAT": "1001",
  "TWO,SAM": "1002",
  "KNOWN,NOBODY": "9",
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
  officerName: string,
  overrides: Partial<NormalizedArrest>,
): Omit<NormalizedArrest, "incidents"> & Partial<NormalizedArrest> {
  return {
    bookingNo,
    sourceRowCount: 1,
    fieldValues: {
      Report_No: ["200000001"],
      Arrest_Date: ["2024-01-02T00:00:00.000Z"],
      Arrest_Time: ["1899-12-30T13:45:00.000Z"],
      Arr_Officer_Badge: [BADGES[officerName]!],
      Arrest_Officer_Name: [officerName],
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
    officers: {
      arresting: officer(BADGES[officerName]!, officerName),
      assisting: null,
      transporting: null,
      booking: null,
    },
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

// The run's files in the source's state folder, by name.
let state: string;
const stateFile = (name: string) => readFile(path.join(state, name), "utf8");

// Runs the transform command on the bookings, with the real data context on
// the database, the workspace's source-name mapping and its call cache.
async function transformArrests(arrests: NormalizedArrest[]) {
  const dir = await mkdtemp(path.join(root, "run-"));
  state = await mkdtemp(path.join(root, "state-"));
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
  const output = await mkdtemp(path.join(root, "output-"));
  const result = await transformSource(
    namespace,
    [jsonl, provenance],
    {},
    {
      sourcesRoot: root,
      state,
      env: { DATABASE_URL: db.connectionString, INTAKE_WORKSPACE: root },
      produces: source.produces,
      beginCompletion: async () => {},
      complete: async () => {},
      loadSourceModule: async () => transform,
      readXlsx: async () => [],
      digest: async () => "source-digest",
      makeWorkspace: async () => ({
        outputDirectory: output,
        commandId: "transform-1",
        logger: { info: () => {}, error: () => {} },
        close: () => {},
      }),
      createEmitSink: () => ({
        emit: async () => {},
        records: async function* () {},
        flush: async () => [],
      }),
      loadExcludedRecords: async () => new Map(),
      writeEnvelope: async (directory, id, digest, manifest) =>
        Artifacts.write(
          directory,
          buildArtifactsEnvelope(id, digest, manifest),
        ),
    },
  );
  if ("error" in result) throw new Error(result.error.stderr);
  return Artifacts.read(result.artifactsPath);
}

const recordsOf = (
  artifacts: Awaited<ReturnType<typeof transformArrests>>,
  kind: string,
) =>
  artifacts.spec.artifacts.find((artifact) => artifact.kind === kind)?.spec
    .records ?? {};

async function importArrests(arrests: NormalizedArrest[]) {
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
  const artifacts = await transformArrests(arrests);
  return { artifacts, plan: await importArtifacts(artifacts, ledger) };
}

async function importArtifacts(
  artifacts: Awaited<ReturnType<typeof transformArrests>>,
  ledger: ReturnType<typeof createSourceNameToCanonicalIdLedger>,
) {
  // The arrest record kinds only: the two aggregate kinds are not under test.
  artifacts.spec.artifacts = artifacts.spec.artifacts.filter(
    ({ kind }) => kind !== "ArrestProfiles" && kind !== "AgencyArrestProfiles",
  );
  const context = new DataContext({
    client: { connect: async () => {}, end: async () => {}, query: db.query },
    ledger,
    commandName: "irving-arrests",
    validationDate: new Date("2026-12-26"),
  });
  addSourceFacades(context, artifacts);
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
// Sam Two transports; the booking officer is badge 1001, which only ONE,PAT
// holds in this file, so the badge alone names Pat One.
const twoIncidents = {
  sourceRowCount: 2,
  officers: {
    arresting: officer("1001", "ONE,PAT"),
    assisting: null,
    transporting: officer("1002", "TWO,SAM"),
    booking: officer("1001", null),
  },
  incidents: [
    arrest("1000001", "ONE,PAT").incidents[0]!,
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
const links = () =>
  rows(
    "select a.booking_number, l.role, l.agency_personnel_id, l.source_officer_name from public.arrest_agency_personnel l join public.arrest a on a.id = l.arrest_id order by 1, 2, 3",
  );
const linkOrder = (link: Record<string, unknown>) =>
  [link.booking_number, link.role, link.agency_personnel_id].join("|");
const agencyAnnotations = () =>
  rows(
    "select id, subject_kind, agency_id, field, value, message, status from public.data_annotation where subject_id = 'agency-irving' and source_namespace = 'gov/irvingtx/arrests' order by message",
  );

test("the transform's records become arrest rows with their incidents, charges, offenses and officer links", async () => {
  const { artifacts, plan } = await importArrests([
    arrest("1000001", "ONE,PAT", twoIncidents),
    arrest("1000002", "TWO,SAM", { charges: [], offenses: [] }),
    arrest("1000003", "KNOWN,NOBODY", {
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
      arrest_officer_name: "ONE,PAT",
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
  // One link for each role whose officer has a TCOLE ID; KNOWN,NOBODY has none.
  expect(await links()).toEqual([
    {
      booking_number: "1000001",
      role: "arresting",
      agency_personnel_id: "ap-1",
      source_officer_name: "ONE,PAT",
    },
    {
      booking_number: "1000001",
      role: "booking",
      agency_personnel_id: "ap-1",
      source_officer_name: null,
    },
    {
      booking_number: "1000001",
      role: "transporting",
      agency_personnel_id: "ap-2",
      source_officer_name: "TWO,SAM",
    },
    {
      booking_number: "1000002",
      role: "arresting",
      agency_personnel_id: "ap-2",
      source_officer_name: "TWO,SAM",
    },
  ]);
  // The plain-case badge of each officer is set on the officer's row, which
  // had none, by a partial update named by the source's own ID of the row.
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
  const own = (id: string) =>
    ledger.sourceIdFor(namespace, "AgencyPersonnel", id);
  expect(recordsOf(artifacts, "AgencyPersonnel")).toEqual({
    [await own("ap-1")]: {
      metadata: { action: "PATCH", name: await own("ap-1") },
      spec: { badge_number: "1001" },
    },
    [await own("ap-2")]: {
      metadata: { action: "PATCH", name: await own("ap-2") },
      spec: { badge_number: "1002" },
    },
  });
  expect(
    await rows(
      "select id, badge_number, title, start_date::text, personnel_id from public.agency_personnel order by id",
    ),
  ).toEqual([
    {
      id: "ap-1",
      badge_number: "1001",
      title: "Officer",
      start_date: "2015-01-01",
      personnel_id: "p-1",
    },
    {
      id: "ap-2",
      badge_number: "1002",
      title: "Officer",
      start_date: "2015-01-01",
      personnel_id: "p-2",
    },
  ]);
  // Every record is the source's own, and the only field the import changes
  // on a row another source created is the badge number of the two rows.
  expect(artifacts.metadata.namespace).toBe(namespace);
  // The only field is the badge number, with the record of where the value
  // came from that the import keeps for every field it sets.
  const set = (to: string, sourceId: string) => [
    { path: "badge_number", action: "set", from: null, to },
    {
      path: "data_source_values",
      action: "set",
      from: {},
      to: {
        badge_number: {
          value: to,
          effective_value: to,
          source_namespace: namespace,
          source_record_id: sourceId,
        },
      },
    },
  ];
  expect(
    plan.spec.mutations.filter(
      (mutation) =>
        "kind" in mutation &&
        (mutation.kind.startsWith("AgencyPersonnel") ||
          mutation.kind.startsWith("Personnel")),
    ),
  ).toMatchObject([
    {
      kind: "AgencyPersonnelUpdate",
      name: "ap-1",
      spec: { operations: set("1001", await own("ap-1")) },
    },
    {
      kind: "AgencyPersonnelUpdate",
      name: "ap-2",
      spec: { operations: set("1002", await own("ap-2")) },
    },
  ]);
  // The transform command wrote the two files of the run, and nothing else.
  expect((await readdir(state)).sort()).toEqual([
    "arrest-badge-report.json",
    "arrest-officer-tcole-ids.csv",
  ]);
  expect(await stateFile("arrest-officer-tcole-ids.csv")).toBe(
    [
      "booking_no,role,badge,name,tcole_public_guid,filled_by",
      '1000001,arresting,1001,"ONE,PAT",900001,badge and name',
      '1000001,transporting,1002,"TWO,SAM",900002,badge and name',
      "1000001,booking,1001,,900001,badge alone",
      '1000002,arresting,1002,"TWO,SAM",900002,badge and name',
      '1000003,arresting,9,"KNOWN,NOBODY",,',
      "",
    ].join("\n"),
  );
  const report = JSON.parse(await stateFile("arrest-badge-report.json")) as {
    totals: Record<string, unknown>;
    loadedLinkIsNotTheRuns: unknown[];
  };
  expect(report.totals).toMatchObject({
    bookings: 3,
    plainCaseBadges: 2,
    badgeNumbersSet: 2,
  });
  // The database had no arrest before this run.
  expect(report.loadedLinkIsNotTheRuns).toEqual([]);
  // No file of the run holds a canonical ID.
  for (const name of await readdir(state))
    expect(await stateFile(name)).not.toMatch(
      /\bap-[12]\b|\bp-[12]\b|agency-irving/,
    );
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
      message:
        "No neighborhood income is recorded for 1 of this agency's arrests.",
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
    arrest("1000001", "ONE,PAT", {
      ...twoIncidents,
      charges: [],
      offenses: [],
    }),
    arrest("1000002", "TWO,SAM", {
      charges: [],
      offenses: [],
      enrichment: noBeat,
    }),
    arrest("1000003", "ONE,PAT", {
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
      message:
        "No neighborhood income is recorded for 2 of this agency's arrests.",
      status: "active",
    },
    {
      id: first[2]!.id,
      value: 2,
      message: "No police beat is recorded for 2 of this agency's arrests.",
      status: "active",
    },
    { id: first[3]!.id, status: "resolved" },
  ]);

  // Every booking has a charge record again: the finding is resolved.
  await importArrests([
    arrest("1000001", "ONE,PAT", twoIncidents),
    arrest("1000002", "TWO,SAM", { enrichment: noBeat }),
    arrest("1000003", "ONE,PAT", { enrichment: noBeat }),
  ]);
  expect(await agencyAnnotations()).toMatchObject([
    { id: first[0]!.id, status: "resolved" },
    { id: first[1]!.id, value: 2, status: "active" },
    { id: first[2]!.id, value: 2, status: "active" },
    { id: first[3]!.id, status: "resolved" },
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
  const { artifacts, plan } = await importArrests([
    arrest("1000001", "ONE,PAT", twoIncidents),
    arrest("1000002", "TWO,SAM", { enrichment: noBeat }),
    arrest("1000003", "ONE,PAT", { enrichment: noBeat }),
  ]);
  expect(plan.spec.mutations).toEqual([]);
  // Each officer's row has its badge number now, so no record sets one.
  expect(recordsOf(artifacts, "AgencyPersonnel")).toEqual({});
});

test("a booking and role whose loaded link is another officer's gets the link of the run's officer too, and the loaded link stays", async () => {
  const before = await links();
  expect(before).toContainEqual({
    booking_number: "1000002",
    role: "arresting",
    agency_personnel_id: "ap-2",
    source_officer_name: "TWO,SAM",
  });
  const noBeat = {
    beat: null,
    beatStatus: "missing_arrest_location",
    incomeTract: null,
    income: null,
    incomeStatus: "missing_residential_address",
    arrestGeocode: null,
    homePoint: null,
  };
  // The placed file gives the arresting officer of booking 1000002 the TCOLE
  // ID of Pat One; the loaded link of that booking and role is Sam Two's.
  const booking = arrest("1000002", "TWO,SAM", { enrichment: noBeat });
  booking.officers.arresting = officer("1002", "TWO,SAM", "900001");
  await importArrests([
    arrest("1000001", "ONE,PAT", twoIncidents),
    booking,
    arrest("1000003", "ONE,PAT", { enrichment: noBeat }),
  ]);
  expect(await links()).toEqual(
    [
      ...before,
      {
        booking_number: "1000002",
        role: "arresting",
        agency_personnel_id: "ap-1",
        source_officer_name: "TWO,SAM",
      },
    ].sort((a, b) => linkOrder(a).localeCompare(linkOrder(b))),
  );
  const report = JSON.parse(await stateFile("arrest-badge-report.json")) as {
    loadedLinkIsNotTheRuns: Record<string, unknown>[];
  };
  expect(report.loadedLinkIsNotTheRuns).toMatchObject([
    { booking: "1000002", role: "arresting" },
  ]);
});

test("the TCOLE ID file of a run is accepted by acquire as it is, and a run with it placed links the same officers", async () => {
  const bookings = () => [
    arrest("2000001", "ONE,PAT", {
      officers: {
        arresting: officer("1001", "ONE,PAT"),
        assisting: officer("1002", "TWO,SAM"),
        transporting: officer("9", "KNOWN,NOBODY"),
        booking: officer("1001", null),
      },
    }),
    arrest("2000002", "TWO,SAM"),
  ];
  const first = await transformArrests(bookings());
  const csv = await stateFile("arrest-officer-tcole-ids.csv");
  const placed = bookings();
  expect(applyTcoleIdFile(placed, csv)).toBe(4);
  expect(
    placed.flatMap(({ officers }) =>
      Object.values(officers).map((one) => one?.tcolePublicGuid ?? null),
    ),
  ).toEqual(["900001", "900002", null, "900001", "900002", null, null, null]);
  const second = await transformArrests(placed);
  expect(recordsOf(second, "ArrestAgencyPersonnel")).toEqual(
    recordsOf(first, "ArrestAgencyPersonnel"),
  );
  expect(Object.keys(recordsOf(second, "ArrestAgencyPersonnel"))).toHaveLength(
    4,
  );
  // The second run's file has the same TCOLE IDs, each now from the file.
  expect(await stateFile("arrest-officer-tcole-ids.csv")).toBe(
    csv.replace(/,(badge and name|badge alone)$/gm, ",file"),
  );
});
