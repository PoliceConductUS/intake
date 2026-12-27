import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// The arrest record tables (import-arrest-records, design D1). Every value
// is synthetic.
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
    insert into public.police_beat(id,agency_id,code,name,geometry)
    values ('beat-a1','agency-a','A1','Beat A1','{"type":"Polygon","coordinates":[[[0,0],[0,1],[1,1],[0,0]]]}');
    insert into public.arrest(id,agency_id,booking_number,arrest_date,source_row_count)
    values ('arrest-1','agency-a','1000001','2024-01-02',1);
  `);
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

describe("arrest", () => {
  test("holds every field of a booking", async () => {
    await database.query(`
      insert into public.arrest(
        id,agency_id,booking_number,arrestee_name,arrestee_home_zip,
        arrestee_race,arrestee_sex,arrestee_age,arrest_date,arrest_time,
        source_district,source_row_count,
        report_no,arr_officer_badge,arrest_officer_name,booking_date,booking_time,
        assisting_officers,transporting_officers,booking_officer)
      values (
        'arrest-full','agency-a','1000002','EXAMPLE,PERSON','00001',
        'W','F','30','2024-01-03','13:45',
        'A1',2,
        '240000001','1001','SYNTHETIC,OFFICER','2024-01-03','14:10',
        'SYNTHETIC,HELPER','SYNTHETIC,DRIVER','2002')`);
    expect(
      (
        await database.query(
          "select arrestee_name, arrest_time::text, source_row_count from public.arrest where id = 'arrest-full'",
        )
      ).rows,
    ).toEqual([
      {
        arrestee_name: "EXAMPLE,PERSON",
        arrest_time: "13:45:00",
        source_row_count: 2,
      },
    ]);
  });

  test("holds no incident number, home address, arrest location or value placed from them", async () => {
    expect(
      (
        await database.query(
          `select column_name from information_schema.columns
           where table_schema = 'public' and table_name = 'arrest'
             and column_name in ('incident_numbers','arrestee_home_address','arrestee_home_latitude','arrestee_home_longitude','residential_tract_geoid','arrest_location','arrest_latitude','arrest_longitude','arrest_geocode_method','arrest_geocode_quality','police_beat_id','beat_status','income_status')`,
        )
      ).rows,
    ).toEqual([]);
  });

  test("a booking number is used once at an agency", async () => {
    await expect(
      database.query(
        "insert into public.arrest(id,agency_id,booking_number,arrest_date,source_row_count) values ('arrest-dup','agency-a','1000001','2024-01-02',1)",
      ),
    ).rejects.toThrow(/arrest_agency_id_booking_number_key/);
  });

  test("an arrest needs its agency and its date", async () => {
    await expect(
      database.query(
        "insert into public.arrest(id,booking_number,arrest_date,source_row_count) values ('arrest-x','1000003','2024-01-02',1)",
      ),
    ).rejects.toThrow(/agency_id/);
    await expect(
      database.query(
        "insert into public.arrest(id,agency_id,booking_number,source_row_count) values ('arrest-x','agency-a','1000003',1)",
      ),
    ).rejects.toThrow(/arrest_date/);
  });
});

describe("arrest_incident", () => {
  test("holds each source row of a booking with its own incident number, home address, arrest location and beat, in source order", async () => {
    await database.query(`
      insert into public.arrest_incident(
        id,arrest_id,source_ordinal,incident_number,arrestee_home_address,
        arrestee_home_latitude,arrestee_home_longitude,residential_tract_geoid,
        arrest_location,arrest_latitude,arrest_longitude,arrest_geocode_method,
        arrest_geocode_quality,police_beat_id,beat_status,income_status)
      values
        ('incident-1','arrest-1',1,'24-000002','1 EXAMPLE ST, A PLACE, TX 00001',
         32.5,-96.5,'48113000100','100 EXAMPLE RD',32.6,-96.6,'address point',
         'HIGH','beat-a1','matched','matched'),
        ('incident-2','arrest-1',2,'24-000001','2 OTHER ST, A PLACE, TX 00001',
         null,null,null,'EXAMPLE RD/OTHER RD',null,null,null,
         null,null,'missing_geocode_evidence','geocoder_no_match')`);
    expect(
      (
        await database.query(
          "select source_ordinal, incident_number, arrestee_home_address, arrest_location, police_beat_id from public.arrest_incident where arrest_id = 'arrest-1' order by source_ordinal",
        )
      ).rows,
    ).toEqual([
      {
        source_ordinal: 1,
        incident_number: "24-000002",
        arrestee_home_address: "1 EXAMPLE ST, A PLACE, TX 00001",
        arrest_location: "100 EXAMPLE RD",
        police_beat_id: "beat-a1",
      },
      {
        source_ordinal: 2,
        incident_number: "24-000001",
        arrestee_home_address: "2 OTHER ST, A PLACE, TX 00001",
        arrest_location: "EXAMPLE RD/OTHER RD",
        police_beat_id: null,
      },
    ]);
  });

  test("keeps a row with no incident number, home address or arrest location", async () => {
    await database.query(
      "insert into public.arrest_incident(id,arrest_id,source_ordinal,beat_status,income_status) values ('incident-3','arrest-1',3,'missing_arrest_location','missing_residential_address')",
    );
    expect(
      (
        await database.query(
          "select incident_number, arrestee_home_address, arrest_location from public.arrest_incident where id = 'incident-3'",
        )
      ).rows,
    ).toEqual([
      {
        incident_number: null,
        arrestee_home_address: null,
        arrest_location: null,
      },
    ]);
  });

  test("a position is used once in a booking", async () => {
    await expect(
      database.query(
        "insert into public.arrest_incident(id,arrest_id,source_ordinal,beat_status,income_status) values ('incident-4','arrest-1',3,'matched','matched')",
      ),
    ).rejects.toThrow(/arrest_incident_arrest_id_source_ordinal_key/);
  });

  test("an incident needs its arrest, and its beat must exist", async () => {
    await expect(
      database.query(
        "insert into public.arrest_incident(id,source_ordinal,beat_status,income_status) values ('incident-x',1,'matched','matched')",
      ),
    ).rejects.toThrow(/arrest_id/);
    await expect(
      database.query(
        "insert into public.arrest_incident(id,arrest_id,source_ordinal,police_beat_id,beat_status,income_status) values ('incident-x','arrest-1',9,'no-beat','matched','matched')",
      ),
    ).rejects.toThrow(/arrest_incident_police_beat_id_fkey/);
  });
});

describe("arrest_charge and arrest_offense", () => {
  test("exact repeated charge rows stay separate rows", async () => {
    await database.query(`
      insert into public.arrest_charge(id,arrest_id,charge_code,charge_literal,charge_level,source_ordinal)
      values
        ('charge-1','arrest-1','C1','SYNTHETIC CHARGE  ','MA',1),
        ('charge-2','arrest-1','C1','SYNTHETIC CHARGE  ','MA',2),
        ('charge-3','arrest-1','C2','OTHER CHARGE','MB',3)`);
    expect(
      (
        await database.query(
          "select count(*)::int as rows, count(distinct (charge_code, charge_literal, charge_level))::int as records from public.arrest_charge where arrest_id = 'arrest-1'",
        )
      ).rows,
    ).toEqual([{ rows: 3, records: 2 }]);
    expect(
      (
        await database.query(
          "select charge_literal from public.arrest_charge where id = 'charge-1'",
        )
      ).rows,
    ).toEqual([{ charge_literal: "SYNTHETIC CHARGE  " }]);
  });

  test("a position is used once in a booking", async () => {
    await expect(
      database.query(
        "insert into public.arrest_charge(id,arrest_id,charge_code,charge_literal,charge_level,source_ordinal) values ('charge-4','arrest-1','C3','X','MC',3)",
      ),
    ).rejects.toThrow(/arrest_charge_arrest_id_source_ordinal_key/);
    await database.query(
      "insert into public.arrest_offense(id,arrest_id,offense_code,description,source_offenses,source_ordinal) values ('offense-1','arrest-1','O1','SYNTHETIC OFFENSE','1',1)",
    );
    await expect(
      database.query(
        "insert into public.arrest_offense(id,arrest_id,offense_code,description,source_offenses,source_ordinal) values ('offense-2','arrest-1','O2','X','2',1)",
      ),
    ).rejects.toThrow(/arrest_offense_arrest_id_source_ordinal_key/);
  });
});

describe("arrest_agency_personnel", () => {
  // link-arrests-by-badge, decision 4: one row is one officer in one role on
  // one arrest.
  test("a booking can link two officers, and the same officer, arrest and role only once", async () => {
    await database.query(`
      insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name)
      values
        ('link-1','arrest-1','ap-a1','arresting','SYNTHETIC,ONE'),
        ('link-2','arrest-1','ap-a2','arresting','SYNTHETIC,TWO')`);
    await expect(
      database.query(
        "insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name) values ('link-3','arrest-1','ap-a1','arresting','SYNTHETIC,ONE')",
      ),
    ).rejects.toThrow(
      /arrest_agency_personnel_arrest_id_agency_personnel_id_role_key/,
    );
  });

  test("one officer with three roles on one arrest is three rows, and a booking officer has no name", async () => {
    await database.query(`
      insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name)
      values
        ('link-5','arrest-1','ap-a1','transporting','SYNTHETIC,ONE'),
        ('link-6','arrest-1','ap-a1','booking',null)`);
    expect(
      (
        await database.query(
          "select role, source_officer_name from public.arrest_agency_personnel where arrest_id = 'arrest-1' and agency_personnel_id = 'ap-a1' order by role",
        )
      ).rows,
    ).toEqual([
      { role: "arresting", source_officer_name: "SYNTHETIC,ONE" },
      { role: "booking", source_officer_name: null },
      { role: "transporting", source_officer_name: "SYNTHETIC,ONE" },
    ]);
  });

  test("a role outside the four fails, and a link needs a role", async () => {
    await expect(
      database.query(
        "insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name) values ('link-7','arrest-1','ap-a2','witness','SYNTHETIC,TWO')",
      ),
    ).rejects.toThrow(/arrest_agency_personnel_role_check/);
    await expect(
      database.query(
        "insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,source_officer_name) values ('link-8','arrest-1','ap-a2','SYNTHETIC,TWO')",
      ),
    ).rejects.toThrow(/"role"/);
  });

  test("a source officer name is not blank when present", async () => {
    await expect(
      database.query(
        "insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name) values ('link-9','arrest-1','ap-a2','assisting',' ')",
      ),
    ).rejects.toThrow(/arrest_agency_personnel_source_officer_name_check/);
  });

  test("a link needs an officer", async () => {
    await expect(
      database.query(
        "insert into public.arrest_agency_personnel(id,arrest_id,role,source_officer_name) values ('link-4','arrest-1','arresting','SYNTHETIC,NONE')",
      ),
    ).rejects.toThrow(/agency_personnel_id/);
  });
});

describe("reference rows", () => {
  test("a beat code is used once at an agency", async () => {
    await expect(
      database.query(
        `insert into public.police_beat(id,agency_id,code,name,geometry) values ('beat-dup','agency-a','A1','Again','{"type":"Polygon","coordinates":[]}')`,
      ),
    ).rejects.toThrow(/police_beat_agency_id_code_key/);
  });

  test("a beat's geometry is a Polygon or a MultiPolygon", async () => {
    await expect(
      database.query(
        `insert into public.police_beat(id,agency_id,code,name,geometry) values ('beat-point','agency-a','A2','Point','{"type":"Point","coordinates":[0,0]}')`,
      ),
    ).rejects.toThrow(/police_beat_geometry_check/);
  });

  test("a tract has one income row, and a topcoded one says so", async () => {
    await database.query(
      "insert into public.census_tract_household_income(id,tract_geoid,estimate,margin_of_error,estimate_annotation,margin_of_error_annotation,topcoded,vintage) values ('tract-1','48113000100',250000,null,'250,000+','***',true,'ACS2024_Current')",
    );
    expect(
      (
        await database.query(
          "select topcoded from public.census_tract_household_income where tract_geoid = '48113000100'",
        )
      ).rows,
    ).toEqual([{ topcoded: true }]);
    await expect(
      database.query(
        "insert into public.census_tract_household_income(id,tract_geoid,estimate,topcoded,vintage) values ('tract-2','48113000100',50000,false,'ACS2024_Current')",
      ),
    ).rejects.toThrow(/census_tract_household_income_tract_geoid_key/);
  });

  test("income bands hold a label and limits, and the last has no upper limit", async () => {
    await database.query(`
      insert into public.household_income_band(id,label,lower_limit,upper_limit)
      values ('band-1','Under $25,000',0,25000), ('band-6','$150,000 or more',150000,null)`);
    await expect(
      database.query(
        "insert into public.household_income_band(id,label,lower_limit,upper_limit) values ('band-bad','Backwards',50000,25000)",
      ),
    ).rejects.toThrow(/household_income_band_check/);
    await expect(
      database.query(
        "insert into public.household_income_band(id,label,lower_limit,upper_limit) values ('band-dup','Under $25,000',1,2)",
      ),
    ).rejects.toThrow(/household_income_band_label_key/);
  });
});

test("each new table has its graph role", async () => {
  expect(
    (
      await database.query(
        `select table_name, properties ->> 'graph' as role from meta.catalog
         where table_name in ('arrest','arrest_agency_personnel','arrest_charge','arrest_incident','arrest_offense','police_beat','census_tract_household_income','household_income_band')
         order by table_name`,
      )
    ).rows,
  ).toEqual([
    { table_name: "arrest", role: "record" },
    { table_name: "arrest_agency_personnel", role: "record" },
    { table_name: "arrest_charge", role: "record" },
    { table_name: "arrest_incident", role: "record" },
    { table_name: "arrest_offense", role: "record" },
    { table_name: "census_tract_household_income", role: "operational" },
    { table_name: "household_income_band", role: "operational" },
    { table_name: "police_beat", role: "record" },
  ]);
});
