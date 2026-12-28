import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// site_arrest_coverage after a refresh at as-of 2026-12-03 with a two-year
// filing period (import-arrest-records, design D4; ADR 0050). Every value is
// synthetic.
//
// agency-s: selected (p-1 and p-2 Current)
//   arrest-1  2024-01-15, 2 source rows, links ap-s1 and ap-s2
//             charges: 3 rows, 2 distinct records; offenses: 2 rows, 1 distinct
//   arrest-2  2024-03-02, 1 source row, links ap-s1, no charge, no offense;
//             ap-s3 is its transporting officer only
//   arrest-1  ap-s1 is also its transporting and its booking officer: one
//             officer in three roles on one arrest
//   arrest-3  2023-11-30, 1 source row, no arresting officer, 1 charge,
//             1 offense; ap-s2 is its booking officer only
// Incidents (beat-52 is the agency's beat; tract 0100 has the estimate
// 30,000, in band-2; tract 0300 has no estimate; tract 0600 has an estimate
// below every band):
//   arrest-1  incident 1: no beat, tract 0300; incident 2: beat-52, tract 0100
//   arrest-2  incident 1: beat-52, tract 0300; incident 2: beat-52, no tract
//   arrest-3  incident 1: no beat, tract 0600
// Every link not named otherwise has the role arresting
// (link-arrests-by-badge, decision 7).
// agency-m: selected (p-5, p-6 and p-7 Current); beat-7 is its beat; no
// charge and no offense. Tract 0200 has the estimate 25,000, band-2's
// lower_limit; tract 0500 has the estimate 50,000, band-2's upper_limit and
// band-3's lower_limit.
//   arrest-m1  2024-05-01, incident: no beat, tract 0100; ap-m1 arresting,
//              ap-m2 transporting
//   arrest-m2  2024-05-02, incident: beat-7, tract 0300; ap-m1 arresting,
//              ap-m2 transporting
//   arrest-m3  2024-05-03, no arrest_incident row; ap-m3 arresting
//   arrest-m4  2024-05-04, incident: beat-7, tract 0200; no officer
//   arrest-m5  2024-05-05, incident: beat-7, tract 0500; no officer
// agency-b: aged out (p-3 Former, ended 2015); arrest-b links ap-b
// agency-u: no staff, not selected; arrest-u
// Every field of the data_source_values of an arrest of agency-s or agency-m
// has the source namespace test/synthetic/arrests. Every field of arrest-b
// and arrest-u has test/synthetic/other.
let database: IntakeDatabase;
let coverageRowsOfEmptyDatabase: Record<string, unknown>[];

beforeAll(async () => {
  database = await startIntakeDatabase();
  // Before any row is inserted: the first refresh of an empty database.
  await database.query("select public.refresh_site_projections('2026-12-03')");
  coverageRowsOfEmptyDatabase = (
    await database.query("select * from public.site_arrest_coverage")
  ).rows;
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
    values
      ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
      ('lp-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
      ('lp-a','/tx/test-county/a-place/','place','A Place','lp-area','a-place',null);
    insert into public.state_filing_period(location_path_id,years,citation)
    values ('lp-tx',2,'Tex. Civ. Prac. & Rem. Code § 16.003');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
    values
      ('agency-s','Agency S','A Place','TX','1 St','00001',1,1,'agency-s','lp-a'),
      ('agency-m','Agency M','A Place','TX','4 St','00004',1,1,'agency-m','lp-a'),
      ('agency-b','Agency B','A Place','TX','2 St','00002',1,1,'agency-b','lp-a'),
      ('agency-u','Agency U','A Place','TX','3 St','00003',1,1,'agency-u','lp-a');
    insert into public.personnel(id,first_name,slug)
    values
      ('p-1','Pat','p-1'), ('p-2','Sam','p-2'), ('p-3','Lee','p-3'), ('p-4','Kai','p-4'),
      ('p-5','Max','p-5'), ('p-6','Ria','p-6'), ('p-7','Ned','p-7');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,labels)
    values
      ('ap-s1','agency-s','p-1','Officer','2016-01-01',null,'[]'),
      ('ap-s2','agency-s','p-2','Officer','2016-01-01',null,'[]'),
      ('ap-s3','agency-s','p-4','Officer','2016-01-01',null,'[]'),
      ('ap-m1','agency-m','p-5','Officer','2016-01-01',null,'[]'),
      ('ap-m2','agency-m','p-6','Officer','2016-01-01',null,'[]'),
      ('ap-m3','agency-m','p-7','Officer','2016-01-01',null,'[]'),
      ('ap-b','agency-b','p-3','Officer','2010-01-01','2015-01-01','[]');
    insert into public.arrest(id,agency_id,booking_number,arrest_date,source_row_count)
    values
      ('arrest-1','agency-s','1000001','2024-01-15',2),
      ('arrest-2','agency-s','1000002','2024-03-02',1),
      ('arrest-3','agency-s','1000003','2023-11-30',1),
      ('arrest-m1','agency-m','4000001','2024-05-01',1),
      ('arrest-m2','agency-m','4000002','2024-05-02',1),
      ('arrest-m3','agency-m','4000003','2024-05-03',1),
      ('arrest-m4','agency-m','4000004','2024-05-04',1),
      ('arrest-m5','agency-m','4000005','2024-05-05',1),
      ('arrest-b','agency-b','2000001','2012-05-05',1),
      ('arrest-u','agency-u','3000001','2024-02-02',1);
    update public.arrest
    set data_source_values = jsonb_build_object(
      'booking_number', jsonb_build_object(
        'value', booking_number, 'effective_value', booking_number,
        'source_namespace', source.namespace, 'source_record_id', booking_number),
      'arrest_date', jsonb_build_object(
        'value', arrest_date, 'effective_value', arrest_date,
        'source_namespace', source.namespace, 'source_record_id', booking_number))
    from (values
      ('agency-s','test/synthetic/arrests'),
      ('agency-m','test/synthetic/arrests'),
      ('agency-b','test/synthetic/other'),
      ('agency-u','test/synthetic/other')) as source(agency_id,namespace)
    where arrest.agency_id = source.agency_id;
    insert into public.police_beat(id,agency_id,code,name,geometry)
    values
      ('beat-52','agency-s','52','Beat 52','{"type":"Polygon","coordinates":[]}'),
      ('beat-7','agency-m','7','Beat 7','{"type":"Polygon","coordinates":[]}');
    insert into public.census_tract_household_income(id,tract_geoid,estimate,topcoded,vintage)
    values
      ('tract-1','48113000100',30000,false,'SYNTHETIC'),
      ('tract-2','48113000200',25000,false,'SYNTHETIC'),
      ('tract-5','48113000500',50000,false,'SYNTHETIC'),
      ('tract-3','48113000300',null,false,'SYNTHETIC'),
      ('tract-6','48113000600',10000,false,'SYNTHETIC');
    insert into public.household_income_band(id,label,lower_limit,upper_limit)
    values
      ('band-2','$25,000–$49,999',25000,50000),
      ('band-3','$50,000–$74,999',50000,75000);
    insert into public.arrest_incident(id,arrest_id,source_ordinal,police_beat_id,beat_status,residential_tract_geoid,income_status)
    values
      ('incident-1a','arrest-1',1,null,'missing_arrest_location','48113000300','unavailable_acs_income'),
      ('incident-1b','arrest-1',2,'beat-52','matched','48113000100','matched'),
      ('incident-2a','arrest-2',1,'beat-52','matched','48113000300','unavailable_acs_income'),
      ('incident-2b','arrest-2',2,'beat-52','matched',null,'missing_residential_address'),
      ('incident-3a','arrest-3',1,null,'missing_arrest_location','48113000600','matched'),
      ('incident-m1a','arrest-m1',1,null,'missing_arrest_location','48113000100','matched'),
      ('incident-m2a','arrest-m2',1,'beat-7','matched','48113000300','unavailable_acs_income'),
      ('incident-m4a','arrest-m4',1,'beat-7','matched','48113000200','matched'),
      ('incident-m5a','arrest-m5',1,'beat-7','matched','48113000500','matched');
    insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name)
    values
      ('link-1','arrest-1','ap-s1','arresting','SYNTHETIC,ONE'),
      ('link-2','arrest-1','ap-s2','arresting','SYNTHETIC,TWO'),
      ('link-3','arrest-2','ap-s1','arresting','SYNTHETIC,ONE'),
      ('link-4','arrest-2','ap-s3','transporting','SYNTHETIC,FOUR'),
      ('link-5','arrest-3','ap-s2','booking',null),
      ('link-6','arrest-1','ap-s1','transporting','SYNTHETIC,ONE'),
      ('link-7','arrest-1','ap-s1','booking',null),
      ('link-m1','arrest-m1','ap-m1','arresting','SYNTHETIC,FIVE'),
      ('link-m2','arrest-m2','ap-m1','arresting','SYNTHETIC,FIVE'),
      ('link-m3','arrest-m1','ap-m2','transporting','SYNTHETIC,SIX'),
      ('link-m4','arrest-m2','ap-m2','transporting','SYNTHETIC,SIX'),
      ('link-m5','arrest-m3','ap-m3','arresting','SYNTHETIC,SEVEN'),
      ('link-b','arrest-b','ap-b','arresting','SYNTHETIC,THREE');
    insert into public.arrest_charge(id,arrest_id,charge_code,charge_literal,charge_level,source_ordinal)
    values
      ('charge-1','arrest-1','C1','SYNTHETIC CHARGE','MA',1),
      ('charge-2','arrest-1','C1','SYNTHETIC CHARGE','MA',2),
      ('charge-3','arrest-1','C2','OTHER CHARGE','MB',3),
      ('charge-4','arrest-3','C1','SYNTHETIC CHARGE','MA',1),
      ('charge-b','arrest-b','C1','SYNTHETIC CHARGE','MA',1),
      ('charge-u','arrest-u','C1','SYNTHETIC CHARGE','MA',1);
    insert into public.arrest_offense(id,arrest_id,offense_code,description,source_offenses,source_ordinal)
    values
      ('offense-1','arrest-1','O1','SYNTHETIC OFFENSE','1',1),
      ('offense-2','arrest-1','O1','SYNTHETIC OFFENSE','1',2),
      ('offense-3','arrest-3','O1','SYNTHETIC OFFENSE','1',1);
  `);
  await database.query("select public.refresh_site_projections('2026-12-03')");
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  return (await database.query(sql)).rows;
}

const coverage = (where: string): Promise<Record<string, unknown>[]> =>
  rows(`
    select
      agency_id, agency_personnel_id, first_month, last_month, arrest_count,
      source_arrest_row_count, charge_row_count, distinct_charge_record_count,
      arrest_with_charge_count, arrest_without_charge_count, offense_row_count,
      distinct_offense_record_count, arrest_with_offense_count,
      arrest_without_officer_count, arrest_without_beat_count,
      arrest_without_income_band_count, source_namespace
    from public.site_arrest_coverage
    where ${where}`);

describe("site_arrest_coverage", () => {
  test("the fixture's agencies are selected, aged out and not reached", async () => {
    expect(
      await rows(
        "select row_id, published from public.reached_record where table_name = 'public.agency' order by row_id",
      ),
    ).toEqual([
      { row_id: "agency-b", published: false },
      { row_id: "agency-m", published: true },
      { row_id: "agency-s", published: true },
    ]);
  });

  test("an agency's row counts all its bookings, with or without an officer", async () => {
    expect(
      await coverage("agency_id = 'agency-s' and agency_personnel_id is null"),
    ).toEqual([
      {
        agency_id: "agency-s",
        agency_personnel_id: null,
        first_month: "2023-11",
        last_month: "2024-03",
        arrest_count: 3,
        source_arrest_row_count: 4,
        charge_row_count: 4,
        distinct_charge_record_count: 3,
        arrest_with_charge_count: 2,
        arrest_without_charge_count: 1,
        offense_row_count: 3,
        distinct_offense_record_count: 2,
        arrest_with_offense_count: 2,
        arrest_without_officer_count: 1,
        arrest_without_beat_count: 1,
        arrest_without_income_band_count: 2,
        source_namespace: "test/synthetic/arrests",
      },
    ]);
  });

  test("an officer's row counts the bookings linked to that agency_personnel row", async () => {
    expect(await coverage("agency_personnel_id = 'ap-s1'")).toEqual([
      {
        agency_id: "agency-s",
        agency_personnel_id: "ap-s1",
        first_month: "2024-01",
        last_month: "2024-03",
        arrest_count: 2,
        source_arrest_row_count: 3,
        charge_row_count: 3,
        distinct_charge_record_count: 2,
        arrest_with_charge_count: 1,
        arrest_without_charge_count: 1,
        offense_row_count: 2,
        distinct_offense_record_count: 1,
        arrest_with_offense_count: 1,
        arrest_without_officer_count: null,
        arrest_without_beat_count: 0,
        arrest_without_income_band_count: 1,
        source_namespace: "test/synthetic/arrests",
      },
    ]);
    expect(await coverage("agency_personnel_id = 'ap-s2'")).toEqual([
      {
        agency_id: "agency-s",
        agency_personnel_id: "ap-s2",
        first_month: "2024-01",
        last_month: "2024-01",
        arrest_count: 1,
        source_arrest_row_count: 2,
        charge_row_count: 3,
        distinct_charge_record_count: 2,
        arrest_with_charge_count: 1,
        arrest_without_charge_count: 0,
        offense_row_count: 2,
        distinct_offense_record_count: 1,
        arrest_with_offense_count: 1,
        arrest_without_officer_count: null,
        arrest_without_beat_count: 0,
        arrest_without_income_band_count: 0,
        source_namespace: "test/synthetic/arrests",
      },
    ]);
  });

  test("a booking has no beat when none of its incidents has one, and no income band when no incident's tract has an estimate in a band", async () => {
    // arrest-1 has one incident with no beat and one with a beat, so only
    // arrest-3 has no beat. arrest-2's tract has no estimate and arrest-3's
    // estimate is in no band. ap-s1 has arrest-1 and arrest-2; ap-s2 has
    // arrest-1.
    expect(
      await rows(
        "select agency_personnel_id, arrest_count, arrest_without_beat_count, arrest_without_income_band_count from public.site_arrest_coverage where agency_id = 'agency-s' order by agency_personnel_id nulls first",
      ),
    ).toEqual([
      {
        agency_personnel_id: null,
        arrest_count: 3,
        arrest_without_beat_count: 1,
        arrest_without_income_band_count: 2,
      },
      {
        agency_personnel_id: "ap-s1",
        arrest_count: 2,
        arrest_without_beat_count: 0,
        arrest_without_income_band_count: 1,
      },
      {
        agency_personnel_id: "ap-s2",
        arrest_count: 1,
        arrest_without_beat_count: 0,
        arrest_without_income_band_count: 0,
      },
    ]);
  });

  const missingData = (where: string): Promise<Record<string, unknown>[]> =>
    rows(`
      select
        agency_personnel_id, arrest_count, arrest_without_beat_count,
        arrest_without_income_band_count
      from public.site_arrest_coverage
      where ${where}
      order by agency_personnel_id nulls first`);

  test("an officer's row counts the officer's arrests with no beat and with no income band", async () => {
    // ap-m1 is the arresting officer of arrest-m1 (no beat, a band) and of
    // arrest-m2 (a beat, no band).
    expect(await missingData("agency_personnel_id = 'ap-m1'")).toEqual([
      {
        agency_personnel_id: "ap-m1",
        arrest_count: 2,
        arrest_without_beat_count: 1,
        arrest_without_income_band_count: 1,
      },
    ]);
  });

  test("an officer who is only the transporting officer of arrests with no beat or no income band has no row", async () => {
    expect(
      await rows(
        "select arrest_id, role from public.arrest_agency_personnel as link inner join public.reached_record as reached on reached.table_name = 'public.arrest_agency_personnel' and reached.row_id = link.id and reached.published where link.agency_personnel_id = 'ap-m2' order by arrest_id",
      ),
    ).toEqual([
      { arrest_id: "arrest-m1", role: "transporting" },
      { arrest_id: "arrest-m2", role: "transporting" },
    ]);
    expect(await missingData("agency_personnel_id = 'ap-m2'")).toEqual([]);
  });

  test("an arrest with no arrest_incident row has no beat and no income band", async () => {
    expect(
      await rows(
        "select count(*)::integer as incident_count from public.arrest_incident where arrest_id = 'arrest-m3'",
      ),
    ).toEqual([{ incident_count: 0 }]);
    // arrest-m3 is ap-m3's only arrest.
    expect(await missingData("agency_personnel_id = 'ap-m3'")).toEqual([
      {
        agency_personnel_id: "ap-m3",
        arrest_count: 1,
        arrest_without_beat_count: 1,
        arrest_without_income_band_count: 1,
      },
    ]);
  });

  test("a tract estimate on a band's lower_limit is in that band, and one on its upper_limit is in the next band", async () => {
    expect(
      await rows(
        "select incident.arrest_id, income.estimate, band.id as band_id from public.arrest_incident as incident inner join public.census_tract_household_income as income on income.tract_geoid = incident.residential_tract_geoid left join public.household_income_band as band on band.lower_limit = income.estimate or band.upper_limit = income.estimate where incident.arrest_id in ('arrest-m4', 'arrest-m5') order by incident.arrest_id, band.id",
      ),
    ).toEqual([
      { arrest_id: "arrest-m4", estimate: 25000, band_id: "band-2" },
      { arrest_id: "arrest-m5", estimate: 50000, band_id: "band-2" },
      { arrest_id: "arrest-m5", estimate: 50000, band_id: "band-3" },
    ]);
    // Of agency-m's 5 arrests, only arrest-m2 and arrest-m3 have no income
    // band: arrest-m4 and arrest-m5 are not counted. arrest-m1 and arrest-m3
    // have no beat.
    expect(
      await missingData(
        "agency_id = 'agency-m' and agency_personnel_id is null",
      ),
    ).toEqual([
      {
        agency_personnel_id: null,
        arrest_count: 5,
        arrest_without_beat_count: 2,
        arrest_without_income_band_count: 2,
      },
    ]);
  });

  test("an arrest that is not reached, or not published, with another source namespace does not fail the refresh and adds no source namespace to a scope", async () => {
    expect(
      await rows(
        "select a.id, reached.published, array_agg(distinct field.value ->> 'source_namespace') as source_namespaces from public.arrest as a left join public.reached_record as reached on reached.table_name = 'public.arrest' and reached.row_id = a.id cross join lateral jsonb_each(a.data_source_values) as field where a.id in ('arrest-b', 'arrest-u') group by a.id, reached.published order by a.id",
      ),
    ).toEqual([
      {
        id: "arrest-b",
        published: false,
        source_namespaces: ["test/synthetic/other"],
      },
      {
        id: "arrest-u",
        published: null,
        source_namespaces: ["test/synthetic/other"],
      },
    ]);
    // The refresh in beforeAll succeeded with these two arrests present.
    expect(
      await rows(
        "select agency_id, array_agg(distinct source_namespace) as source_namespaces, count(*)::integer as row_count from public.site_arrest_coverage group by agency_id order by agency_id",
      ),
    ).toEqual([
      {
        agency_id: "agency-m",
        source_namespaces: ["test/synthetic/arrests"],
        row_count: 3,
      },
      {
        agency_id: "agency-s",
        source_namespaces: ["test/synthetic/arrests"],
        row_count: 3,
      },
    ]);
  });

  test("an officer with several roles on one arrest is counted once, from the arresting link", async () => {
    expect(
      await rows(
        "select role from public.arrest_agency_personnel as link inner join public.reached_record as reached on reached.table_name = 'public.arrest_agency_personnel' and reached.row_id = link.id and reached.published where link.agency_personnel_id = 'ap-s1' and link.arrest_id = 'arrest-1' order by role",
      ),
    ).toEqual([
      { role: "arresting" },
      { role: "booking" },
      { role: "transporting" },
    ]);
    // arrest-1 once and arrest-2 once: its 2 source rows, 3 charge rows and
    // 2 offense rows are not counted again for the other two roles.
    expect(await coverage("agency_personnel_id = 'ap-s1'")).toMatchObject([
      {
        arrest_count: 2,
        source_arrest_row_count: 3,
        charge_row_count: 3,
        distinct_charge_record_count: 2,
        arrest_with_charge_count: 1,
        arrest_without_charge_count: 1,
        offense_row_count: 2,
        distinct_offense_record_count: 1,
        arrest_with_offense_count: 1,
      },
    ]);
    // The agency's counts are the same too.
    expect(
      await coverage("agency_id = 'agency-s' and agency_personnel_id is null"),
    ).toMatchObject([
      {
        arrest_count: 3,
        source_arrest_row_count: 4,
        charge_row_count: 4,
        offense_row_count: 3,
        arrest_without_officer_count: 1,
      },
    ]);
  });

  test("an officer who is only the transporting officer of an arrest has no arrest counted", async () => {
    expect(
      await rows(
        "select role from public.arrest_agency_personnel as link inner join public.reached_record as reached on reached.table_name = 'public.arrest_agency_personnel' and reached.row_id = link.id and reached.published where link.agency_personnel_id = 'ap-s3'",
      ),
    ).toEqual([{ role: "transporting" }]);
    expect(await coverage("agency_personnel_id = 'ap-s3'")).toEqual([]);
  });

  test("only a reached agency and its officers have rows", async () => {
    expect(
      await rows(
        "select agency_id, agency_personnel_id from public.site_arrest_coverage order by agency_personnel_id nulls first, agency_id",
      ),
    ).toEqual([
      { agency_id: "agency-m", agency_personnel_id: null },
      { agency_id: "agency-s", agency_personnel_id: null },
      { agency_id: "agency-m", agency_personnel_id: "ap-m1" },
      { agency_id: "agency-m", agency_personnel_id: "ap-m3" },
      { agency_id: "agency-s", agency_personnel_id: "ap-s1" },
      { agency_id: "agency-s", agency_personnel_id: "ap-s2" },
    ]);
  });

  test("the first refresh of an empty database succeeds and gives no row", () => {
    expect(coverageRowsOfEmptyDatabase).toEqual([]);
  });

  // Each of these changes the arrests inside a transaction, refreshes, and
  // rolls back, so the rows the other tests read stay.
  async function refreshAfter(change: string): Promise<unknown> {
    await database.query("begin");
    try {
      await database.query(change);
      await database.query(
        "select public.refresh_site_projections('2026-12-03')",
      );
      return undefined;
    } catch (error) {
      return error;
    } finally {
      await database.query("rollback");
    }
  }

  test("the refresh fails and names the scope when an agency's arrests come from two source namespaces", async () => {
    // arrest-3 has no arresting officer, so only the agency's scope has two.
    const error = await refreshAfter(`
      update public.arrest
      set data_source_values = jsonb_set(
        jsonb_set(data_source_values, '{booking_number,source_namespace}', '"test/synthetic/other"'),
        '{arrest_date,source_namespace}', '"test/synthetic/other"')
      where id = 'arrest-3'`);
    expect(error).toMatchObject({
      message:
        "site_arrest_coverage: the arrests of agency agency-s have the source namespaces test/synthetic/arrests, test/synthetic/other; the arrests of one scope must have exactly one source namespace",
    });
  });

  test("the refresh fails when one arrest has fields from two source namespaces", async () => {
    // arrest-2 is in the agency's scope and in ap-s1's scope; either fails.
    const error = await refreshAfter(`
      update public.arrest
      set data_source_values = jsonb_set(
        data_source_values, '{arrest_date,source_namespace}', '"test/synthetic/other"')
      where id = 'arrest-2'`);
    expect(error).toMatchObject({
      message: expect.stringMatching(
        /^site_arrest_coverage: the arrests of (agency_personnel ap-s1 of )?agency agency-s have the source namespaces test\/synthetic\/arrests, test\/synthetic\/other; /,
      ),
    });
  });

  test("the refresh fails when a reached arrest has a field with no source namespace, or no field", async () => {
    expect(
      await refreshAfter(
        "update public.arrest set data_source_values = '{}' where id = 'arrest-3'",
      ),
    ).toMatchObject({
      message:
        "site_arrest_coverage: the arrests of agency agency-s have the source namespaces test/synthetic/arrests, (none); the arrests of one scope must have exactly one source namespace",
    });
    expect(
      await refreshAfter(
        "update public.arrest set data_source_values = data_source_values #- '{arrest_date,source_namespace}' where id = 'arrest-3'",
      ),
    ).toMatchObject({
      message:
        "site_arrest_coverage: the arrests of agency agency-s have the source namespaces test/synthetic/arrests, (none); the arrests of one scope must have exactly one source namespace",
    });
  });

  test("the failure names an officer's scope by its agency_personnel row and its agency", async () => {
    await expect(
      database.query(
        "select public.site_arrest_scope_source_namespace('agency-s', 'ap-s1', array['test/synthetic/arrests', 'test/synthetic/other'])",
      ),
    ).rejects.toMatchObject({
      message:
        "site_arrest_coverage: the arrests of agency_personnel ap-s1 of agency agency-s have the source namespaces test/synthetic/arrests, test/synthetic/other; the arrests of one scope must have exactly one source namespace",
    });
  });

  test("a refresh that fails leaves the rows as they were", async () => {
    const allRows =
      "select * from public.site_arrest_coverage order by agency_id, agency_personnel_id nulls first";
    const rowsBefore = await rows(allRows);
    expect(
      await coverage("agency_id = 'agency-s' and agency_personnel_id is null"),
    ).toMatchObject([{ source_arrest_row_count: 4 }]);
    let error: unknown;
    await database.query("begin");
    try {
      // arrest-3 gets another source namespace, so agency-s has two, and 5
      // source rows in place of 1, so a refresh that did not fail would give
      // agency-s the source_arrest_row_count 8.
      await database.query(`
        update public.arrest
        set
          source_row_count = 5,
          data_source_values = jsonb_set(
            jsonb_set(data_source_values, '{booking_number,source_namespace}', '"test/synthetic/other"'),
            '{arrest_date,source_namespace}', '"test/synthetic/other"')
        where id = 'arrest-3'`);
      await database.query("savepoint before_refresh");
      try {
        await database.query(
          "select public.refresh_site_projections('2026-12-03')",
        );
      } catch (refreshError) {
        error = refreshError;
        // A failed statement aborts the transaction; this lets it go on. It
        // runs only after a failure, so a refresh that succeeded stays.
        await database.query("rollback to savepoint before_refresh");
      }
      expect(error).toMatchObject({
        message:
          "site_arrest_coverage: the arrests of agency agency-s have the source namespaces test/synthetic/arrests, test/synthetic/other; the arrests of one scope must have exactly one source namespace",
      });
      // The changed arrest is still there; the view does not show it.
      expect(
        await rows(
          "select source_row_count from public.arrest where id = 'arrest-3'",
        ),
      ).toEqual([{ source_row_count: 5 }]);
      expect(await rows(allRows)).toEqual(rowsBefore);
    } finally {
      await database.query("rollback");
    }
  });

  test("a unique index keeps one row for a scope", async () => {
    expect(
      await rows(
        "select indexdef from pg_indexes where schemaname = 'public' and tablename = 'site_arrest_coverage'",
      ),
    ).toEqual([
      {
        indexdef:
          "CREATE UNIQUE INDEX site_arrest_coverage_scope_idx ON public.site_arrest_coverage USING btree (agency_id, agency_personnel_id) NULLS NOT DISTINCT",
      },
    ]);
  });
});
