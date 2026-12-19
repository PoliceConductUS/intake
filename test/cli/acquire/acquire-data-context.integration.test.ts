import { afterAll, beforeAll, expect, test } from "vitest";
import { createAcquireDataContext } from "../../../src/cli/acquire/acquire-data-context.js";
import type { DatabaseClient } from "../../../src/cli/database/index.js";
import type { SourceNameToCanonicalIdLedger } from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../database/intake-postgres.js";

// The selected_agency fixture (test/cli/database/selected-agency.integration.test.ts)
// at 2026-12-03 selects tx-current (3 people), tx-leap-before, tx-leap, tx-cutoff,
// mn-old (1 person each); tx-before is aged out, and tx-federal (a federal
// parent, no people) is not selected.
let database: IntakeDatabase;

beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
    values
      ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
      ('lp-tx-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
      ('lp-tx-place','/tx/test-county/test-city/','place','Test City','lp-tx-area','test-city',null),
      ('lp-mn','/mn/','state','Minnesota',null,'mn','MN'),
      ('lp-mn-area','/mn/test-county/','administrative_area','Test County','lp-mn','test-county',null),
      ('lp-mn-place','/mn/test-county/test-city/','place','Test City','lp-mn-area','test-city',null);
    insert into public.state_filing_period(location_path_id,years,citation)
    values
      ('lp-tx',2,'Tex. Civ. Prac. & Rem. Code § 16.003'),
      ('lp-mn',6,'Minn. Stat. § 541.05, subd. 1(5)');
    insert into public.federal_agency(id,name,slug) values ('fa1','Federal One','federal-one');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id,parent_federal_agency_id)
    values
      ('tx-cutoff','TX Cutoff','Test City','TX','1 St','00001',1,1,'tx-cutoff','lp-tx-place',null),
      ('tx-before','TX Before','Test City','TX','1 St','00001',1,1,'tx-before','lp-tx-place',null),
      ('tx-leap-before','TX Leap Before','Test City','TX','1 St','00001',1,1,'tx-leap-before','lp-tx-place',null),
      ('tx-leap','TX Leap','Test City','TX','1 St','00001',1,1,'tx-leap','lp-tx-place',null),
      ('tx-current','TX Current','Test City','TX','1 St','00001',1,1,'tx-current','lp-tx-place',null),
      ('tx-federal','TX Federal','Test City','TX','1 St','00001',1,1,'tx-federal','lp-tx-place','fa1'),
      ('mn-old','MN Old','Test City','MN','1 St','00001',1,1,'mn-old','lp-mn-place',null);
    insert into public.personnel(id,first_name,slug)
    values ('p1','Person','person-1'),('p2','Person','person-2'),('p3','Person','person-3');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,reported_employment,data_source_values,labels)
    values
      ('ap-cutoff','tx-cutoff','p1','Officer','2010-01-01','2024-12-03',null,'{}','[]'),
      ('ap-before','tx-before','p1','Officer','2010-01-01','2024-12-02',null,'{}','[]'),
      ('ap-leap','tx-leap','p1','Officer','2010-01-01','2026-02-28',null,'{}','[]'),
      ('ap-leap-before','tx-leap-before','p1','Officer','2010-01-01','2026-02-27',null,'{}','[]'),
      ('ap-current-1','tx-current','p1','Officer','2010-01-01',null,null,'{}','[]'),
      ('ap-current-2','tx-current','p2','Officer','2004-05-06',null,null,'{}','[]'),
      ('ap-current-3','tx-current','p3','Officer','1999-01-01','2026-01-01',null,'{}','[]'),
      ('ap-mn-old','mn-old','p1','Officer','2010-01-01','2021-01-01',null,'{}','[]');
  `);
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

const ledger = {
  sourceIdFor: async (_ns: string, _kind: string, canonicalId: string) =>
    `src:${canonicalId}`,
} as unknown as SourceNameToCanonicalIdLedger;

function context() {
  return createAcquireDataContext(
    { query: database.query } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
}

const SELECTED_IN_ORDER = [
  "src:tx-current",
  "src:tx-leap-before",
  "src:tx-leap",
  "src:tx-cutoff",
  "src:mn-old",
];

test("agencies returns the selected agencies, not the aged-out one, by officer count then id descending", async () => {
  const page = await context().agencies({ selectedOn: "2026-12-03" });
  expect(page.items.map((item) => item.agencyId)).toEqual(SELECTED_IN_ORDER);
  expect(page.nextCursor).toBeUndefined();
});

test("the cursor pages through the selected agencies", async () => {
  const seen: string[] = [];
  let cursor: string | undefined;
  let pages = 0;
  do {
    const page = await context().agencies({
      selectedOn: "2026-12-03",
      cursor,
      limit: 4,
    });
    seen.push(...page.items.map((item) => item.agencyId));
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== undefined);
  expect(pages).toBe(2);
  expect(seen).toEqual(SELECTED_IN_ORDER);
});

test("states narrows the selected agencies", async () => {
  const page = await context().agencies({
    selectedOn: "2026-12-03",
    states: ["MN"],
  });
  expect(page.items.map((item) => item.agencyId)).toEqual(["src:mn-old"]);
});

test("earliestCurrentStart is the earliest start date of the current officers, ignoring those who left, and null with none", async () => {
  const page = await context().agencies({ selectedOn: "2026-12-03" });
  expect(
    page.items.map((item) => [item.agencyId, item.earliestCurrentStart]),
  ).toEqual([
    ["src:tx-current", "2004-05-06"],
    ["src:tx-leap-before", null],
    ["src:tx-leap", null],
    ["src:tx-cutoff", null],
    ["src:mn-old", null],
  ]);
});
