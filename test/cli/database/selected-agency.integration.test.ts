import { afterAll, beforeAll, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// public.selected_agency and public.aged_out_agency
// (20261121000200_selected_agency.sql, selected_agency replaced by
// 20261212000000_select_federal_parent_agencies_like_others.sql) for
// synthetic agencies.
//
// /tx/ 2 years: tx-cutoff (end 2024-12-03), tx-before (end 2024-12-02),
//   tx-leap (end 2026-02-28), tx-leap-before (end 2026-02-27),
//   tx-current (no end), tx-unknown-end (Former, unknown end),
//   tx-unknown (Unknown only), tx-federal (federal parent, no rows)
// /mn/ 6 years: mn-old (end 2021-01-01)
// /wa/ no filing period; /no-state-place/ has no state ancestor.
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
      ('lp-mn-place','/mn/test-county/test-city/','place','Test City','lp-mn-area','test-city',null),
      ('lp-wa','/wa/','state','Washington',null,'wa','WA'),
      ('lp-wa-area','/wa/test-county/','administrative_area','Test County','lp-wa','test-county',null),
      ('lp-wa-place','/wa/test-county/test-city/','place','Test City','lp-wa-area','test-city',null),
      ('lp-no-state','/no-state-place/','place','No State Place',null,'no-state-place',null);
    insert into public.state_filing_period(location_path_id,years,citation)
    values
      ('lp-tx',2,'Tex. Civ. Prac. & Rem. Code § 16.003'),
      ('lp-mn',6,'Minn. Stat. § 541.05, subd. 1(5)');
    insert into public.federal_agency(id,name,slug) values ('fa1','Federal One','federal-one');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id,parent_federal_agency_id)
    values
      ('tx-cutoff','TX Cutoff','Test City','TX','1 St','00001',1,1,'tx-cutoff','lp-tx-place',null),
      ('tx-before','TX Before','Test City','TX','1 St','00001',1,1,'tx-before','lp-tx-place',null),
      ('tx-leap','TX Leap','Test City','TX','1 St','00001',1,1,'tx-leap','lp-tx-place',null),
      ('tx-leap-before','TX Leap Before','Test City','TX','1 St','00001',1,1,'tx-leap-before','lp-tx-place',null),
      ('tx-current','TX Current','Test City','TX','1 St','00001',1,1,'tx-current','lp-tx-place',null),
      ('tx-unknown-end','TX Unknown End','Test City','TX','1 St','00001',1,1,'tx-unknown-end','lp-tx-place',null),
      ('tx-unknown','TX Unknown','Test City','TX','1 St','00001',1,1,'tx-unknown','lp-tx-place',null),
      ('tx-federal','TX Federal','Test City','TX','1 St','00001',1,1,'tx-federal','lp-tx-place','fa1'),
      ('mn-old','MN Old','Test City','MN','1 St','00001',1,1,'mn-old','lp-mn-place',null);
    insert into public.personnel(id,first_name,slug) values ('p1','Person','person-1');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,reported_employment,data_source_values,labels)
    values
      ('ap-cutoff','tx-cutoff','p1','Officer','2010-01-01','2024-12-03',null,'{}','[]'),
      ('ap-before','tx-before','p1','Officer','2010-01-01','2024-12-02',null,'{}','[]'),
      ('ap-leap','tx-leap','p1','Officer','2010-01-01','2026-02-28',null,'{}','[]'),
      ('ap-leap-before','tx-leap-before','p1','Officer','2010-01-01','2026-02-27',null,'{}','[]'),
      ('ap-current','tx-current','p1','Officer','2010-01-01',null,null,'{}','[]'),
      ('ap-unknown-end','tx-unknown-end','p1','Officer','2010-01-01',null,'not_employed','{}','[]'),
      ('ap-unknown','tx-unknown','p1','Officer','2030-01-01',null,null,'{}','[]'),
      ('ap-mn-old','mn-old','p1','Officer','2010-01-01','2021-01-01',null,'{}','[]');
  `);
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

async function ids(fn: string, asOf: string): Promise<string[]> {
  const { rows } = await database.query(
    `select id from public.${fn}($1::date) order by id`,
    [asOf],
  );
  return rows.map((row) => String(row.id));
}

// Runs setup and fn in one transaction that is always rolled back, so an
// agency that makes selected_agency raise does not reach other tests.
async function withRolledBack(
  setup: string,
  fn: () => Promise<void>,
): Promise<void> {
  await database.query("begin");
  try {
    await database.query(setup);
    await fn();
  } finally {
    await database.query("rollback");
  }
}

test("an end on the cutoff selects; one day before is aged out", async () => {
  const selected = await ids("selected_agency", "2026-12-03");
  const agedOut = await ids("aged_out_agency", "2026-12-03");
  expect(selected).toContain("tx-cutoff");
  expect(selected).not.toContain("tx-before");
  expect(agedOut).toContain("tx-before");
  expect(agedOut).not.toContain("tx-cutoff");
});

test("as-of 2028-02-29 with 2 years has cutoff 2026-02-28", async () => {
  const selected = await ids("selected_agency", "2028-02-29");
  expect(selected).toContain("tx-leap");
  expect(selected).not.toContain("tx-leap-before");
  expect(await ids("aged_out_agency", "2028-02-29")).toContain(
    "tx-leap-before",
  );
});

test("Minnesota uses six years", async () => {
  expect(await ids("selected_agency", "2026-12-03")).toContain("mn-old");
});

test("a Current row selects; a federal parent alone does not", async () => {
  const selected = await ids("selected_agency", "2026-12-03");
  expect(selected).toContain("tx-current");
  expect(selected).not.toContain("tx-federal");
});

test("Former with an unknown end and Unknown-only are in neither", async () => {
  const selected = await ids("selected_agency", "2026-12-03");
  const agedOut = await ids("aged_out_agency", "2026-12-03");
  for (const id of ["tx-unknown-end", "tx-unknown"]) {
    expect(selected).not.toContain(id);
    expect(agedOut).not.toContain(id);
  }
});

test("the full sets at 2026-12-03", async () => {
  expect(await ids("selected_agency", "2026-12-03")).toEqual([
    "mn-old",
    "tx-current",
    "tx-cutoff",
    "tx-leap",
    "tx-leap-before",
  ]);
  expect(await ids("aged_out_agency", "2026-12-03")).toEqual(["tx-before"]);
});

test("a state with no filing period raises naming the state", async () => {
  await withRolledBack(
    `insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
       values ('wa-old','WA Old','Test City','WA','1 St','00001',1,1,'wa-old','lp-wa-place');
     insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,data_source_values,labels)
       values ('ap-wa-old','wa-old','p1','Officer','2010-01-01','2020-01-01','{}','[]');`,
    async () => {
      await expect(ids("selected_agency", "2026-12-03")).rejects.toThrow(
        /\/wa\//,
      );
    },
  );
});

test("an agency with no state that needs a period raises naming it", async () => {
  await withRolledBack(
    `insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
       values ('stateless-old','Stateless Old','Nowhere','ZZ','1 St','00001',1,1,'stateless-old','lp-no-state');
     insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,data_source_values,labels)
       values ('ap-stateless-old','stateless-old','p1','Officer','2010-01-01','2020-01-01','{}','[]');`,
    async () => {
      await expect(ids("selected_agency", "2026-12-03")).rejects.toThrow(
        /stateless-old/,
      );
    },
  );
});

test("agencies that need no period do not raise", async () => {
  await withRolledBack(
    `insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
       values ('wa-current','WA Current','Test City','WA','1 St','00001',1,1,'wa-current','lp-wa-place'),
              ('stateless-unknown-end','Stateless','Nowhere','ZZ','1 St','00001',1,1,'stateless-unknown-end','lp-no-state');
     insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,reported_employment,data_source_values,labels)
       values ('ap-wa-current','wa-current','p1','Officer','2010-01-01',null,null,'{}','[]'),
              ('ap-wa-current-old','wa-current','p1','Officer','2005-01-01','2008-01-01',null,'{}','[]'),
              ('ap-stateless','stateless-unknown-end','p1','Officer','2010-01-01',null,'not_employed','{}','[]');`,
    async () => {
      const selected = await ids("selected_agency", "2026-12-03");
      expect(selected).toContain("wa-current");
      expect(selected).not.toContain("stateless-unknown-end");
    },
  );
});
