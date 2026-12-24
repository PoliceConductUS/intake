import { afterAll, beforeAll, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// public.employment_status and public.employment_end
// (20261121000000_employment_status.sql) for synthetic agency_personnel rows
// at one fixture agency, with as-of date 2026-12-03.
let database: IntakeDatabase;
let nextId = 0;

beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
      values ('lp-zz','/zz/','state','Test State',null,'zz','ZZ'),
             ('lp-zz-area','/zz/test-county/','administrative_area','Test County','lp-zz','test-county',null),
             ('lp-zz-place','/zz/test-county/test-city/','place','Test City','lp-zz-area','test-city',null);
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
      values ('agency-a','Agency A','Test City','ZZ','1 Test St','00001',1,1,'agency-a','lp-zz-place');
    insert into public.personnel(id,first_name,slug)
      values ('p1','Person','person-1');
  `);
}, 180_000);
afterAll(async () => {
  await database?.stop();
});

type Assignment = {
  start_date?: string;
  end_date?: string;
  reported_employment?: "employed" | "not_employed";
  data_source_values?: Record<string, unknown>;
};

async function insertAssignment(row: Assignment): Promise<string> {
  nextId += 1;
  const id = `ap${nextId}`;
  await database.query(
    `insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,reported_employment,data_source_values,labels)
     values ($1,'agency-a','p1','Officer',$2,$3,$4,$5,'[]')`,
    [
      id,
      row.start_date ?? null,
      row.end_date ?? null,
      row.reported_employment ?? null,
      JSON.stringify(row.data_source_values ?? {}),
    ],
  );
  return id;
}

async function statusAndEnd(
  id: string,
): Promise<{ status: unknown; end: unknown }> {
  const { rows } = await database.query(
    `select public.employment_status(ap, date '2026-12-03') as status,
            to_char(public.employment_end(ap), 'YYYY-MM-DD') as end
     from public.agency_personnel ap where id = $1`,
    [id],
  );
  return { status: rows[0].status, end: rows[0].end };
}

test.each<[string, Assignment, string]>([
  ["end before as-of", { end_date: "2020-01-01" }, "Former"],
  [
    "end equals as-of",
    { start_date: "2020-01-01", end_date: "2026-12-03" },
    "Current",
  ],
  ["no end, not_employed", { reported_employment: "not_employed" }, "Former"],
  ["no end, employed", { reported_employment: "employed" }, "Current"],
  ["no end, null", {}, "Current"],
  [
    "known end wins over employed",
    { end_date: "2020-01-01", reported_employment: "employed" },
    "Former",
  ],
  ["start after as-of", { start_date: "2027-01-01" }, "Unknown"],
  [
    "end before start",
    { start_date: "2020-01-01", end_date: "2019-01-01" },
    "Unknown",
  ],
  ["start equals as-of", { start_date: "2026-12-03" }, "Current"],
  [
    "invalid source start with a valid end",
    {
      end_date: "2020-01-01",
      data_source_values: { start_date: { effective_value: "2020-13-01" } },
    },
    "Unknown",
  ],
  [
    "source start after as-of",
    { data_source_values: { start_date: { effective_value: "2027-01-01" } } },
    "Unknown",
  ],
  [
    "stored dates win over source values",
    {
      start_date: "2020-01-01",
      end_date: "2021-01-01",
      data_source_values: {
        start_date: { effective_value: "unk" },
        end_date: { effective_value: "unk" },
      },
    },
    "Former",
  ],
])("%s", async (_name, row, status) => {
  const ap = await insertAssignment(row);
  const { rows } = await database.query(
    "select public.employment_status(ap, date '2026-12-03') as status from public.agency_personnel ap where id = $1",
    [ap],
  );
  expect(rows[0].status).toBe(status);
});

test("no end and not_employed has an unknown end", async () => {
  const ap = await insertAssignment({ reported_employment: "not_employed" });
  expect(await statusAndEnd(ap)).toEqual({ status: "Former", end: null });
});

test("invalid source dates are Unknown", async () => {
  const ap = await insertAssignment({
    data_source_values: {
      start_date: { effective_value: "unk" },
      end_date: { effective_value: "2024-02-30" },
    },
  });
  expect(await statusAndEnd(ap)).toEqual({ status: "Unknown", end: null });
});

test("source value fallback", async () => {
  const ap = await insertAssignment({
    data_source_values: { end_date: { effective_value: "2021-05-01" } },
  });
  expect(await statusAndEnd(ap)).toEqual({
    status: "Former",
    end: "2021-05-01",
  });
});

test("reported_employment accepts only employed or not_employed", async () => {
  await expect(
    database.query(
      `insert into public.agency_personnel(id,agency_id,personnel_id,title,reported_employment,data_source_values,labels)
       values ('ap-bad','agency-a','p1','Officer','active','{}','[]')`,
    ),
  ).rejects.toThrow(/reported_employment/);
});

test("site_refresh holds at most one row", async () => {
  await database.query(
    "insert into public.site_refresh(refreshed_at, as_of) values (clock_timestamp(), '2026-12-03')",
  );
  await expect(
    database.query(
      "insert into public.site_refresh(refreshed_at, as_of) values (clock_timestamp(), '2026-12-04')",
    ),
  ).rejects.toThrow();
  await database.query("delete from public.site_refresh");
});
