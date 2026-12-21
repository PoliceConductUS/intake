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
      ('tx-twin','TX Current','Test City','TX','1 St','00001',1,1,'tx-twin','lp-tx-place','fa1'),
      ('tx-federal','TX Federal','Test City','TX','1 St','00001',1,1,'tx-federal','lp-tx-place','fa1'),
      ('mn-old','MN Old','Test City','MN','1 St','00001',1,1,'mn-old','lp-mn-place',null);
    insert into public.personnel(id,first_name,slug)
    values ('p1','Person','person-1'),('p2','Person','person-2'),('p3','Person','person-3'),
      ('p4','Person','person-4'),('p5','Person','person-5');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,reported_employment,data_source_values,labels)
    values
      ('ap-cutoff','tx-cutoff','p1','Officer','2010-01-01','2024-12-03',null,'{}','[]'),
      ('ap-before','tx-before','p1','Officer','2010-01-01','2024-12-02',null,'{}','[]'),
      ('ap-leap','tx-leap','p1','Officer','2010-01-01','2026-02-28',null,'{}','[]'),
      ('ap-leap-before','tx-leap-before','p1','Officer','2010-01-01','2026-02-27',null,'{}','[]'),
      ('ap-current-1','tx-current','p1','Officer','2010-01-01',null,null,'{}','[]'),
      ('ap-current-2','tx-current','p2','Officer','2004-05-06',null,null,'{}','[]'),
      ('ap-current-3','tx-current','p3','Officer','1999-01-01','2026-01-01',null,'{}','[]'),
      ('ap-mn-old','mn-old','p1','Officer','2010-01-01','2021-01-01',null,'{}','[]'),
      ('ap-current-4','tx-current','p4','Officer',null,null,null,'{"start_date":{"effective_value":"1990-02-03"}}','[]'),
      ('ap-current-5','tx-current','p5','Officer',null,null,null,'{"start_date":{"effective_value":"1980-02-30"}}','[]');
    insert into public.agency_alternate_name(id,agency_id,name)
    values
      ('an-1','tx-current','TXC'),
      ('an-2','tx-current','Current PD'),
      ('an-3','tx-before','TX Before PD'),
      ('an-4','mn-old','MN Old PD');
  `);
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

const ledger = {
  sourceIdFor: async (_ns: string, _kind: string, canonicalId: string) =>
    `src:${canonicalId}`,
  read: async (_ns: string, _kind: string, sourceId: string) =>
    sourceId.startsWith("src:") ? sourceId.slice(4) : undefined,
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

test("earliestCurrentStart is the earliest start of the current officers, ignoring those who left, read from data_source_values when start_date is null and the value is a real date, and null with none", async () => {
  const page = await context().agencies({ selectedOn: "2026-12-03" });
  expect(
    page.items.map((item) => [item.agencyId, item.earliestCurrentStart]),
  ).toEqual([
    ["src:tx-current", "1990-02-03"],
    ["src:tx-leap-before", null],
    ["src:tx-leap", null],
    ["src:tx-cutoff", null],
    ["src:mn-old", null],
  ]);
});

test("alternate names do not change the count of officers or the order of a page", async () => {
  const page = await context().agencies({ selectedOn: "2026-12-03" });
  expect(
    page.items.map((item) => [item.agencyId, item.alternateNames]),
  ).toEqual([
    ["src:tx-current", ["Current PD", "TXC"]],
    ["src:tx-leap-before", []],
    ["src:tx-leap", []],
    ["src:tx-cutoff", []],
    ["src:mn-old", ["MN Old PD"]],
  ]);
  const first = await context().agencies({
    selectedOn: "2026-12-03",
    limit: 1,
  });
  expect(first.items.map((item) => item.agencyId)).toEqual(["src:tx-current"]);
  // The cursor carries the count of officers: five, not one per alternate name.
  expect(Buffer.from(first.nextCursor!, "base64").toString("utf8")).toBe(
    "5:tx-current",
  );
  const rest = await context().agencies({
    selectedOn: "2026-12-03",
    cursor: first.nextCursor,
  });
  expect(rest.items.map((item) => item.agencyId)).toEqual(
    SELECTED_IN_ORDER.slice(1),
  );
});

test("earliestStart is the earliest start of any officer, current or former, read from data_source_values when start_date is null and the value is a real date", async () => {
  const page = await context().agencies({ selectedOn: "2026-12-03" });
  expect(page.items.map((item) => [item.agencyId, item.earliestStart])).toEqual(
    [
      ["src:tx-current", "1990-02-03"],
      ["src:tx-leap-before", "2010-01-01"],
      ["src:tx-leap", "2010-01-01"],
      ["src:tx-cutoff", "2010-01-01"],
      ["src:mn-old", "2010-01-01"],
    ],
  );
});

test("agencyNamesInState lists every other agency of the state with its alternate names, a same-named one too", async () => {
  const names = await context().agencyNamesInState("TX", "src:tx-current");
  expect(
    [...names].sort((a, b) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b)),
    ),
  ).toEqual(
    [
      { name: "TX Before", alternateNames: ["TX Before PD"] },
      { name: "TX Current", alternateNames: [] },
      { name: "TX Cutoff", alternateNames: [] },
      { name: "TX Federal", alternateNames: [] },
      { name: "TX Leap", alternateNames: [] },
      { name: "TX Leap Before", alternateNames: [] },
    ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  );
});

test("agencyNamesInState reads a state's agencies once and leaves out each caller's own agency by ID", async () => {
  let reads = 0;
  const counted = createAcquireDataContext(
    {
      query: (sql: string, params?: unknown[]) => {
        if (sql.includes("where a.state = $1")) reads += 1;
        return database.query(sql, params);
      },
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  const forTwin = await counted.agencyNamesInState("TX", "src:tx-twin");
  const forCurrent = await counted.agencyNamesInState("TX", "src:tx-current");
  expect(reads).toBe(1);
  expect(forTwin.map((agency) => agency.name)).toContain("TX Current");
  expect(forCurrent.map((agency) => agency.name)).toContain("TX Current");
  expect(forCurrent).toHaveLength(6);
});

test("agencyNamesInState fails for a source ID the ledger does not have", async () => {
  await expect(context().agencyNamesInState("TX", "unknown")).rejects.toThrow(
    "unknown",
  );
});

test("agencyNamesInState reads the state again after a failed read", async () => {
  let reads = 0;
  const failsOnce = createAcquireDataContext(
    {
      query: (sql: string, params?: unknown[]) => {
        if (sql.includes("where a.state = $1")) {
          reads += 1;
          if (reads === 1) return Promise.reject(new Error("connection lost"));
        }
        return database.query(sql, params);
      },
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  await expect(
    failsOnce.agencyNamesInState("TX", "src:tx-current"),
  ).rejects.toThrow("connection lost");
  const names = await failsOnce.agencyNamesInState("TX", "src:tx-current");
  expect(reads).toBe(2);
  expect(names).toHaveLength(6);
});

test("agencyNamesInState shares one read between two calls at the same time", async () => {
  let reads = 0;
  const counted = createAcquireDataContext(
    {
      query: (sql: string, params?: unknown[]) => {
        if (sql.includes("where a.state = $1")) reads += 1;
        return database.query(sql, params);
      },
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  const [forTwin, forCurrent] = await Promise.all([
    counted.agencyNamesInState("TX", "src:tx-twin"),
    counted.agencyNamesInState("TX", "src:tx-current"),
  ]);
  expect(reads).toBe(1);
  expect(forTwin).toHaveLength(6);
  expect(forCurrent).toHaveLength(6);
});

test("agencyNamesInState fails both calls that wait on one failed read, and reads the state again after", async () => {
  let reads = 0;
  const failsOnce = createAcquireDataContext(
    {
      query: (sql: string, params?: unknown[]) => {
        if (sql.includes("where a.state = $1")) {
          reads += 1;
          if (reads === 1) return Promise.reject(new Error("connection lost"));
        }
        return database.query(sql, params);
      },
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  const [first, second] = await Promise.allSettled([
    failsOnce.agencyNamesInState("TX", "src:tx-current"),
    failsOnce.agencyNamesInState("TX", "src:tx-twin"),
  ]);
  expect(reads).toBe(1);
  expect(first).toMatchObject({
    status: "rejected",
    reason: { message: "connection lost" },
  });
  expect(second).toMatchObject({
    status: "rejected",
    reason: { message: "connection lost" },
  });
  expect(
    await failsOnce.agencyNamesInState("TX", "src:tx-current"),
  ).toHaveLength(6);
  expect(reads).toBe(2);
});

test.each([
  [{ id: "x", name: null, alternate_names: [] }],
  [{ id: "x", name: "X PD", alternate_names: [null] }],
  [{ id: "x", name: "X PD", alternate_names: null }],
])(
  "agencyNamesInState stops on an agency row it cannot read: %j",
  async (row) => {
    const reads = createAcquireDataContext(
      {
        query: async () => ({ rows: [row] }),
      } as unknown as DatabaseClient,
      ledger,
      "test/namespace",
    );
    await expect(
      reads.agencyNamesInState("TX", "src:tx-current"),
    ).rejects.toThrow(/agency x in TX/);
  },
);

test("agencies reads the selected agencies once per date across the pages of one context", async () => {
  const selections: unknown[] = [];
  const counted = createAcquireDataContext(
    {
      query: (sql: string, params?: unknown[]) => {
        if (sql.includes("selected_agency")) selections.push(params?.[0]);
        return database.query(sql, params);
      },
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await counted.agencies({
      selectedOn: "2026-12-03",
      cursor,
      limit: 2,
    });
    seen.push(...page.items.map((item) => item.agencyId));
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  expect(seen).toEqual(SELECTED_IN_ORDER);
  await counted.agencies({ selectedOn: "2026-12-04" });
  expect(selections).toEqual(["2026-12-03", "2026-12-04"]);
});

test("agencies reads the selected agencies again after a failed read", async () => {
  let selections = 0;
  const failsOnce = createAcquireDataContext(
    {
      query: (sql: string, params?: unknown[]) => {
        if (sql.includes("selected_agency")) {
          selections += 1;
          if (selections === 1)
            return Promise.reject(new Error("connection lost"));
        }
        return database.query(sql, params);
      },
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  await expect(
    failsOnce.agencies({ selectedOn: "2026-12-03" }),
  ).rejects.toThrow("connection lost");
  const page = await failsOnce.agencies({ selectedOn: "2026-12-03" });
  expect(page.items.map((item) => item.agencyId)).toEqual(SELECTED_IN_ORDER);
  expect(selections).toBe(2);
});

const agencyRow = {
  id: "x",
  name: "X PD",
  state: "TX",
  county: null,
  place: null,
  officer_count: 1,
  earliest_current_start: null,
  earliest_start: null,
  alternate_names: [],
};

test.each([
  [{ ...agencyRow, alternate_names: [null] }],
  [{ ...agencyRow, alternate_names: null }],
  [{ ...agencyRow, alternate_names: "X" }],
  [{ ...agencyRow, name: null }],
  [{ ...agencyRow, state: null }],
  [{ ...agencyRow, officer_count: "1" }],
])("agencies stops on an agency row it cannot read: %j", async (row) => {
  const reads = createAcquireDataContext(
    {
      query: async (sql: string) => ({
        rows: sql.includes("selected_agency") ? [{ id: "x" }] : [row],
      }),
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  await expect(reads.agencies({ selectedOn: "2026-12-03" })).rejects.toThrow(
    /Cannot read agency x: /,
  );
});

test("agencies stops on a selected agency row it cannot read", async () => {
  const reads = createAcquireDataContext(
    {
      query: async (sql: string) => ({
        rows: sql.includes("selected_agency") ? [{ id: null }] : [],
      }),
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  await expect(reads.agencies({ selectedOn: "2026-12-03" })).rejects.toThrow(
    "Cannot read a selected agency on 2026-12-03: id: Invalid input: expected string, received null",
  );
});

test.each([
  ["has no separator", Buffer.from("tx-current", "utf8").toString("base64")],
  [
    "has a count that is not a number",
    Buffer.from("five:tx-current").toString("base64"),
  ],
  ["has no id", Buffer.from("5:").toString("base64")],
  [
    "has a count past the largest int4",
    Buffer.from("2147483648:tx-current").toString("base64"),
  ],
])("agencies stops on a cursor that %s", async (_label, cursor) => {
  await expect(
    context().agencies({ selectedOn: "2026-12-03", cursor }),
  ).rejects.toThrow(
    `Cannot read the cursor ${JSON.stringify(cursor)}: it is not an officer count and an agency id.`,
  );
});

test("agencies shares one read of the selected agencies between two pages asked for at the same time", async () => {
  let selections = 0;
  const counted = createAcquireDataContext(
    {
      query: (sql: string, params?: unknown[]) => {
        if (sql.includes("selected_agency")) selections += 1;
        return database.query(sql, params);
      },
    } as unknown as DatabaseClient,
    ledger,
    "test/namespace",
  );
  const [all, first] = await Promise.all([
    counted.agencies({ selectedOn: "2026-12-03" }),
    counted.agencies({ selectedOn: "2026-12-03", limit: 1 }),
  ]);
  expect(selections).toBe(1);
  expect(all.items.map((item) => item.agencyId)).toEqual(SELECTED_IN_ORDER);
  expect(first.items.map((item) => item.agencyId)).toEqual(["src:tx-current"]);
});
