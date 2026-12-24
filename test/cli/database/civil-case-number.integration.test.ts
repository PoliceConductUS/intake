import { afterAll, beforeAll, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

let database: IntakeDatabase;
beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(
    "insert into public.location_path(location_path_id,path,level,display_name,segment,state_code) values ('case-number-state','/zz/','state','Test State','zz','ZZ')",
  );
}, 180_000);
afterAll(async () => {
  await database?.stop();
});

const addCase = (id: string, court: string | null) =>
  database.query(
    `insert into public.civil_cases(id,title,cause_number,court,filed_date,claims_summary,slug,location_path_id)
       values ($1,'Test case','3:22-cv-01193',$2,'2022-01-01','Synthetic claims',$1,'case-number-state')`,
    [id, court],
  );

test.each([
  ["a court", "txnd"],
  ["no court", null],
])("a case number is used once with %s", async (_name, court) => {
  await addCase(`first-${court}`, court);
  await expect(addCase(`second-${court}`, court)).rejects.toThrow(
    /civil_cases_court_cause_number_key/,
  );
});

test("two courts can use the same case number", async () => {
  await addCase("case-ord", "ord");
  await addCase("case-mnd", "mnd");
  expect(
    (
      await database.query(
        "select id from public.civil_cases where court in ('ord','mnd') order by id",
      )
    ).rows,
  ).toEqual([{ id: "case-mnd" }, { id: "case-ord" }]);
});
