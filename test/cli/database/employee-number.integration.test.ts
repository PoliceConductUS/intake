import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// agency_personnel.employee_number (import-arrest-records, design D2). Every
// value is synthetic.
let database: IntakeDatabase;

beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
    values
      ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
      ('lp-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
      ('lp-a','/tx/test-county/a-place/','place','A Place','lp-area','a-place',null);
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
    values
      ('agency-a','Agency A','A Place','TX','1 St','00001',1,1,'agency-a','lp-a'),
      ('agency-b','Agency B','A Place','TX','2 St','00002',1,1,'agency-b','lp-a');
    insert into public.personnel(id,first_name,slug)
    values ('p-1','Pat','p-1'), ('p-2','Sam','p-2'), ('p-3','Lee','p-3');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,labels)
    values
      ('ap-a1','agency-a','p-1','Officer','[]'),
      ('ap-a2','agency-a','p-2','Officer','[]'),
      ('ap-b3','agency-b','p-3','Officer','[]');
  `);
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

const setEmployeeNumber = (id: string, value: string | null) =>
  database.query(
    "update public.agency_personnel set employee_number = $2 where id = $1",
    [id, value],
  );

describe("agency_personnel.employee_number", () => {
  test("is unique within an agency", async () => {
    await setEmployeeNumber("ap-a1", "1234");
    await expect(setEmployeeNumber("ap-a2", "1234")).rejects.toThrow(
      /agency_personnel_agency_id_employee_number_key/,
    );
  });

  test("two agencies can use the same number", async () => {
    await setEmployeeNumber("ap-b3", "1234");
    expect(
      (
        await database.query(
          "select id from public.agency_personnel where employee_number = '1234' order by id",
        )
      ).rows,
    ).toEqual([{ id: "ap-a1" }, { id: "ap-b3" }]);
  });

  test("is not blank", async () => {
    await expect(setEmployeeNumber("ap-a2", " ")).rejects.toThrow(
      /agency_personnel_employee_number_not_blank/,
    );
  });
});
