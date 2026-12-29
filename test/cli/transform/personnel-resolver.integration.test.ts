import { afterAll, beforeAll, expect, test } from "vitest";
import {
  defaultDatabaseClientFactory,
  type DatabaseClient,
} from "../../../src/cli/database/index.js";
import type { SourceNameToCanonicalIdLedger } from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import { createTransformDataContext } from "../../../src/cli/transform/personnel-resolver.js";
import type { PersonnelQuery } from "../../../src/cli/transform/source-transform.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../database/intake-postgres.js";

// The resolver's queries of agencies and officers against the real schema: the
// start and end of each agency_personnel row, and the filing period through the agency's state
// (design decision 2); several agencies of one text (design decision 24).
let database: IntakeDatabase;
let client: DatabaseClient;

beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
      values ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
             ('lp-tx-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
             ('lp-tx-place','/tx/test-county/test-city/','place','Test City','lp-tx-area','test-city',null),
             ('lp-zz','/zz/','state','No Period',null,'zz','ZZ'),
             ('lp-zz-place','/zz/x/','place','X','lp-zz','x',null),
             ('lp-federal','/federal/','place','Federal',null,'federal',null);
    insert into public.state_filing_period(location_path_id,years,citation)
      values ('lp-tx',2,'Tex. Civ. Prac. & Rem. Code 16.003');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
      values ('agency-tx','Test City Police','Test City','TX','1 Test St','00001',1,1,'agency-tx','lp-tx-place'),
             ('agency-big','Test County Sheriff','Test City','TX','2 Test St','00001',1,1,'agency-big','lp-tx-place'),
             ('agency-zz','No Period Police','Nowhere','ZZ','1 Test St','00001',1,1,'agency-zz','lp-zz-place'),
             ('agency-federal','Federal Agency','Washington','DC','1 Test St','00001',1,1,'agency-federal','lp-federal');
    insert into public.personnel(id,first_name,last_name,slug)
      values ('p1','John','Smith','john-smith'),
             ('p2','Ann','Jones','ann-jones'),
             ('p3','John','Smith','john-smith-2');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,data_source_values,labels)
      values ('ap-ended','agency-tx','p1','Peace Officer','2000-01-01','2020-03-01','{}','[]'),
             ('ap-read','agency-tx','p2','Peace Officer',null,null,
               '{"start_date":{"effective_value":"2015-06-01"},"end_date":{"effective_value":"2016-01-01"}}','[]'),
             ('ap-big-1','agency-big','p3','Peace Officer','2010-01-01',null,'{}','[]'),
             ('ap-big-2','agency-big','p2','Jailer','2011-01-01',null,'{}','[]'),
             ('ap-big-3','agency-big','p2','Jailer','2009-01-01','2009-06-01','{}','[]'),
             ('ap-zz','agency-zz','p1','Peace Officer','2000-01-01','2001-01-01','{}','[]'),
             ('ap-federal','agency-federal','p1','Agent','2000-01-01','2001-01-01','{}','[]');
  `);
  client = defaultDatabaseClientFactory(database.connectionString);
  await client.connect();
}, 180_000);
afterAll(async () => {
  await client?.end();
  await database?.stop();
});

const ledger = {
  read: async (_namespace: string, _kind: string, id: string) => id,
  sourceIdFor: async (_namespace: string, _kind: string, id: string) => id,
} as unknown as SourceNameToCanonicalIdLedger;

function resolve(...queries: [string, string, string, "filed" | "event"][]) {
  return createTransformDataContext({
    client,
    ledger,
    namespace: "test/source",
    readNames: async (texts) =>
      texts.map(() => ({ type: "unknown", reason: "not asked here" })),
    logger: { info() {} },
    cache: {
      readCallResult: async () => undefined,
      appendOutcome: async () => undefined as never,
    },
    commandId: "transform-1",
    intakeVersion: () => "test",
    now: () => new Date(),
  }).resolvePersonnel(
    queries.map(([text, agency, value, kind]): PersonnelQuery => ({
      record: `${text}|${agency}|${value}`,
      agencyIds: agency.split(","),
      text,
      recordDate: { value, kind },
    })),
  );
}

test("reads the end of an agency_personnel row and the filing period of the agency's state", async () => {
  expect(
    await resolve(
      ["John Smith", "agency-tx", "2022-03-01", "filed"],
      ["John Smith", "agency-tx", "2022-03-02", "filed"],
      ["John Smith", "agency-tx", "2030-01-01", "event"],
    ),
  ).toEqual([
    [{ agencyPersonnelId: "ap-ended" }],
    [{ reason: "no-officer" }],
    [{ agencyPersonnelId: "ap-ended" }],
  ]);
});

test("reads a start and an end held only in data_source_values", async () => {
  expect(
    await resolve(
      ["Ann Jones", "agency-tx", "2015-05-31", "event"],
      ["Ann Jones", "agency-tx", "2017-12-31", "filed"],
      ["Ann Jones", "agency-tx", "2018-01-02", "filed"],
    ),
  ).toEqual([
    [{ reason: "no-officer" }],
    [{ agencyPersonnelId: "ap-read" }],
    [{ reason: "no-officer" }],
  ]);
});

test("links nobody when officers fit at two agencies, and the officer of the one agency where one fits", async () => {
  expect(
    await resolve(
      ["John Smith", "agency-tx,agency-big", "2019-01-01", "filed"],
      ["John Smith", "agency-tx,agency-big", "2023-01-01", "filed"],
    ),
  ).toEqual([
    [{ reason: "no-officer", name: "John Smith" }],
    [{ agencyPersonnelId: "ap-big-1" }],
  ]);
});

test.each([
  ["agency-zz", "No Period Police (agency-zz) at /zz/x/"],
  ["agency-federal", "Federal Agency (agency-federal) at /federal/"],
])(
  "stops at %s, whose state has no filing period, for a filed date",
  async (agency, named) => {
    await expect(
      resolve(["John Smith", agency, "2022-03-01", "filed"]),
    ).rejects.toThrow(`no filing period is found for ${named}`);
    expect(
      await resolve(["John Smith", agency, "2022-03-01", "event"]),
    ).toEqual([
      [{ agencyPersonnelId: agency === "agency-zz" ? "ap-zz" : "ap-federal" }],
    ]);
  },
);
