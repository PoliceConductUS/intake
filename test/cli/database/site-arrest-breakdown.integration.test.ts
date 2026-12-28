import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// site_arrest_breakdown after a refresh at as-of 2026-12-03 with a two-year
// filing period (import-arrest-records, design D4; ADR 0050). Every value is
// synthetic.
//
// agency-s: selected (p-1 and p-2 Current)
//   arrest-1  Mon 2024-01-15 13:45, district D1, arresting ap-s1 and ap-s2
//             charges: C1/MA "SYNTHETIC CHARGE" twice (one record), C2/MB
//             with the same text
//             incident 1: beat-52, tract 0100 (30,000: band-2)
//             incident 2: beat-23, tract 0200 (50,000: band-3)
//   arrest-2  Sat 2024-03-02, no time, no district, arresting ap-s1; ap-s3 is
//             its transporting officer only; no charge
//             incident 1: beat-52, tract 0100 (band-2)
//             incident 2: beat-52, tract 0400 (40,000: band-2)
//   arrest-3  Thu 2023-11-30 02:05, district D1, no arresting officer; ap-s2
//             is its booking officer only; charge C1/MA "Synthetic Charge "
//             (other letter case, a space at the end)
//             incident 1: no beat, tract 0300 (no estimate: no band)
//             incident 2: no beat, no tract
// agency-b: aged out; arrest-b, arresting ap-b, incident in beat-52
// agency-u: not selected; arrest-u, incident in beat-52; ap-u starts after the
//   as-of date, so its employment status is Unknown and nothing reaches it
// agency-t: selected (p-5 Current)
//   arrest-t  Mon 2024-12-30, no time, no district, no charge; arresting ap-u
//             (not reached) and ap-b (reached with published false)
//             incident 1: no beat, tract 0500 (150,000: band-6, no upper limit)
let database: IntakeDatabase;

beforeAll(async () => {
  database = await startIntakeDatabase();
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
      ('agency-b','Agency B','A Place','TX','2 St','00002',1,1,'agency-b','lp-a'),
      ('agency-u','Agency U','A Place','TX','3 St','00003',1,1,'agency-u','lp-a'),
      ('agency-t','Agency T','A Place','TX','4 St','00004',1,1,'agency-t','lp-a');
    insert into public.personnel(id,first_name,slug)
    values
      ('p-1','Pat','p-1'), ('p-2','Sam','p-2'), ('p-3','Lee','p-3'), ('p-4','Kai','p-4'),
      ('p-5','Ash','p-5'), ('p-6','Rae','p-6');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,labels)
    values
      ('ap-s1','agency-s','p-1','Officer','2016-01-01',null,'[]'),
      ('ap-s2','agency-s','p-2','Officer','2016-01-01',null,'[]'),
      ('ap-s3','agency-s','p-4','Officer','2016-01-01',null,'[]'),
      ('ap-b','agency-b','p-3','Officer','2010-01-01','2015-01-01','[]'),
      ('ap-t1','agency-t','p-5','Officer','2016-01-01',null,'[]'),
      ('ap-u','agency-u','p-6','Officer','2027-06-01',null,'[]');
    insert into public.police_beat(id,agency_id,code,name,geometry)
    values
      ('beat-52','agency-s','52','Beat 52','{"type":"Polygon","coordinates":[]}'),
      ('beat-23','agency-s','23','Beat 23','{"type":"Polygon","coordinates":[]}');
    insert into public.census_tract_household_income(id,tract_geoid,estimate,topcoded,vintage)
    values
      ('tract-1','48113000100',30000,false,'SYNTHETIC'),
      ('tract-2','48113000200',50000,false,'SYNTHETIC'),
      ('tract-3','48113000300',null,false,'SYNTHETIC'),
      ('tract-4','48113000400',40000,false,'SYNTHETIC'),
      ('tract-5','48113000500',150000,false,'SYNTHETIC');
    insert into public.household_income_band(id,label,lower_limit,upper_limit)
    values
      ('band-1','Under $25,000',0,25000),
      ('band-2','$25,000–$49,999',25000,50000),
      ('band-3','$50,000–$74,999',50000,75000),
      ('band-6','$150,000 or more',150000,null);
    insert into public.arrest(id,agency_id,booking_number,arrest_date,arrest_time,source_district,source_row_count)
    values
      ('arrest-1','agency-s','1000001','2024-01-15','13:45','D1',2),
      ('arrest-2','agency-s','1000002','2024-03-02',null,null,2),
      ('arrest-3','agency-s','1000003','2023-11-30','02:05','D1',2),
      ('arrest-b','agency-b','2000001','2012-05-05',null,null,1),
      ('arrest-u','agency-u','3000001','2024-02-02',null,null,1),
      ('arrest-t','agency-t','4000001','2024-12-30',null,null,1);
    update public.arrest
    set data_source_values = jsonb_build_object(
      'booking_number', jsonb_build_object(
        'value', booking_number, 'effective_value', booking_number,
        'source_namespace', 'test/synthetic/arrests', 'source_record_id', booking_number));
    insert into public.arrest_incident(id,arrest_id,source_ordinal,police_beat_id,beat_status,residential_tract_geoid,income_status)
    values
      ('incident-1a','arrest-1',1,'beat-52','matched','48113000100','matched'),
      ('incident-1b','arrest-1',2,'beat-23','matched','48113000200','matched'),
      ('incident-2a','arrest-2',1,'beat-52','matched','48113000100','matched'),
      ('incident-2b','arrest-2',2,'beat-52','matched','48113000400','matched'),
      ('incident-3a','arrest-3',1,null,'missing_arrest_location','48113000300','unavailable_acs_income'),
      ('incident-3b','arrest-3',2,null,'missing_arrest_location',null,'missing_residential_address'),
      ('incident-b','arrest-b',1,'beat-52','matched','48113000100','matched'),
      ('incident-u','arrest-u',1,'beat-52','matched','48113000100','matched'),
      ('incident-t','arrest-t',1,null,'missing_arrest_location','48113000500','matched');
    insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name)
    values
      ('link-1','arrest-1','ap-s1','arresting','SYNTHETIC,ONE'),
      ('link-2','arrest-1','ap-s2','arresting','SYNTHETIC,TWO'),
      ('link-3','arrest-2','ap-s1','arresting','SYNTHETIC,ONE'),
      ('link-4','arrest-2','ap-s3','transporting','SYNTHETIC,FOUR'),
      ('link-5','arrest-3','ap-s2','booking',null),
      ('link-6','arrest-1','ap-s1','transporting','SYNTHETIC,ONE'),
      ('link-b','arrest-b','ap-b','arresting','SYNTHETIC,THREE'),
      ('link-t-u','arrest-t','ap-u','arresting','SYNTHETIC,SIX'),
      ('link-t-b','arrest-t','ap-b','arresting','SYNTHETIC,THREE');
    insert into public.arrest_charge(id,arrest_id,charge_code,charge_literal,charge_level,source_ordinal)
    values
      ('charge-1','arrest-1','C1','SYNTHETIC CHARGE','MA',1),
      ('charge-2','arrest-1','C1','SYNTHETIC CHARGE','MA',2),
      ('charge-3','arrest-1','C2','SYNTHETIC CHARGE','MB',3),
      ('charge-4','arrest-3','C1','Synthetic Charge ','MA',1),
      ('charge-b','arrest-b','C1','SYNTHETIC CHARGE','MA',1),
      ('charge-u','arrest-u','C1','SYNTHETIC CHARGE','MA',1);
  `);
  await database.query("select public.refresh_site_projections('2026-12-03')");
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  return (await database.query(sql)).rows;
}

// The rows of one scope and dimension as [bucket, arrest_count,
// charge_row_count, distinct_charge_record_count], in bucket order.
async function buckets(
  scope: string,
  dimension: string,
): Promise<[string, number, number, number][]> {
  const found = await rows(`
    select bucket, arrest_count, charge_row_count, distinct_charge_record_count
    from public.site_arrest_breakdown
    where ${scope} and dimension = '${dimension}'
    order by bucket collate "C"`);
  return found.map((row) => [
    row.bucket as string,
    row.arrest_count as number,
    row.charge_row_count as number,
    row.distinct_charge_record_count as number,
  ]);
}

const AGENCY = "agency_id = 'agency-s' and agency_personnel_id is null";
const AGENCY_T = "agency_id = 'agency-t' and agency_personnel_id is null";

describe("site_arrest_breakdown", () => {
  test("it has the thirteen dimensions of design D4 and no other", async () => {
    expect(
      await rows(
        "select distinct dimension from public.site_arrest_breakdown order by dimension",
      ),
    ).toEqual(
      [
        "arrest_beat",
        "beat_status",
        "charge_code",
        "charge_level",
        "charge_literal",
        "day_of_week",
        "hour",
        "income_band",
        "iso_week",
        "month",
        "residential_tract",
        "source_district",
        "year",
      ].map((dimension) => ({ dimension })),
    );
  });

  test("a booking with incidents in two beats counts once in each beat and once in the agency total", async () => {
    // arrest-1 is in beat-52 and in beat-23. The bucket is the beat's
    // police_beat id.
    expect(await buckets(AGENCY, "arrest_beat")).toEqual([
      ["beat-23", 1, 3, 2],
      ["beat-52", 2, 3, 2],
    ]);
    // Two arrests have a beat and the beat rows sum to three. The agency's
    // total counts arrest-1 once.
    expect(
      await rows(
        `select arrest_count from public.site_arrest_coverage where ${AGENCY}`,
      ),
    ).toEqual([{ arrest_count: 3 }]);
    expect(await buckets(AGENCY, "year")).toEqual([
      ["2023", 1, 1, 1],
      ["2024", 2, 3, 2],
    ]);
  });

  test("a booking with two incidents in one beat counts once in that beat", async () => {
    // arrest-2 has two incidents in beat-52: beat-52 holds arrest-1 and
    // arrest-2, not three.
    expect(
      await rows(
        "select count(*)::integer as incidents from public.arrest_incident where arrest_id = 'arrest-2' and police_beat_id = 'beat-52'",
      ),
    ).toEqual([{ incidents: 2 }]);
    expect(
      await buckets("agency_personnel_id = 'ap-s1'", "arrest_beat"),
    ).toEqual([
      ["beat-23", 1, 3, 2],
      ["beat-52", 2, 3, 2],
    ]);
  });

  test("an incident with no beat is in no beat row, and its beat status is counted", async () => {
    // arrest-3 has no beat on either incident: no beat row holds it, and no
    // row has a null or made-up bucket.
    expect(
      await rows(
        "select count(*)::integer as n from public.site_arrest_breakdown where bucket is null or (dimension = 'arrest_beat' and bucket not in ('beat-52','beat-23'))",
      ),
    ).toEqual([{ n: 0 }]);
    expect(await buckets(AGENCY, "beat_status")).toEqual([
      ["matched", 2, 3, 2],
      ["missing_arrest_location", 1, 1, 1],
    ]);
  });

  test("a booking with two home addresses counts once in each tract and once in each income band", async () => {
    // arrest-1: tracts 0100 and 0200. arrest-2: tracts 0100 and 0400.
    // arrest-3: tract 0300 on one incident and none on the other.
    expect(await buckets(AGENCY, "residential_tract")).toEqual([
      ["48113000100", 2, 3, 2],
      ["48113000200", 1, 3, 2],
      ["48113000300", 1, 1, 1],
      ["48113000400", 1, 0, 0],
    ]);
    // The bucket is the band's household_income_band id. band-2: arrest-1
    // (0100) and arrest-2, whose two tracts are both in band-2, once. band-3:
    // arrest-1 (0200, an estimate equal to the lower limit). Tract 0300 has no
    // estimate, so arrest-3 is in no band.
    expect(await buckets(AGENCY, "income_band")).toEqual([
      ["band-2", 2, 3, 2],
      ["band-3", 1, 3, 2],
    ]);
  });

  test("date and time dimensions count each booking once; a booking with no time or district is in no row", async () => {
    expect(await buckets(AGENCY, "month")).toEqual([
      ["2023-11", 1, 1, 1],
      ["2024-01", 1, 3, 2],
      ["2024-03", 1, 0, 0],
    ]);
    expect(await buckets(AGENCY, "iso_week")).toEqual([
      ["2023-W48", 1, 1, 1],
      ["2024-W03", 1, 3, 2],
      ["2024-W09", 1, 0, 0],
    ]);
    expect(await buckets(AGENCY, "day_of_week")).toEqual([
      ["Mon", 1, 3, 2],
      ["Sat", 1, 0, 0],
      ["Thu", 1, 1, 1],
    ]);
    expect(await buckets(AGENCY, "hour")).toEqual([
      ["02", 1, 1, 1],
      ["13", 1, 3, 2],
    ]);
    expect(await buckets(AGENCY, "source_district")).toEqual([["D1", 2, 4, 3]]);
  });

  test("a booking counts once in each of its charge codes and levels, with that category's charge rows and records", async () => {
    expect(await buckets(AGENCY, "charge_code")).toEqual([
      ["C1", 2, 3, 2],
      ["C2", 1, 1, 1],
    ]);
    expect(await buckets(AGENCY, "charge_level")).toEqual([
      ["MA", 2, 3, 2],
      ["MB", 1, 1, 1],
    ]);
  });

  test("a booking counts once in each charge text it has, and a text is the bucket as stored", async () => {
    // arrest-1 has the text "SYNTHETIC CHARGE" on three charge rows that are
    // two records (C1/MA twice, C2/MB): one booking, three rows, two records.
    // arrest-3 has "Synthetic Charge " under the code C1. The two texts are
    // two buckets: no letter case is changed and no space is removed.
    expect(await buckets(AGENCY, "charge_literal")).toEqual([
      ["SYNTHETIC CHARGE", 1, 3, 2],
      ["Synthetic Charge ", 1, 1, 1],
    ]);
    // arrest-3 has no arresting officer; ap-s3 is a transporting officer only.
    expect(
      await buckets("agency_personnel_id = 'ap-s1'", "charge_literal"),
    ).toEqual([["SYNTHETIC CHARGE", 1, 3, 2]]);
    expect(
      await buckets("agency_personnel_id = 'ap-s2'", "charge_literal"),
    ).toEqual([["SYNTHETIC CHARGE", 1, 3, 2]]);
    expect(
      await buckets("agency_personnel_id = 'ap-s3'", "charge_literal"),
    ).toEqual([]);
  });

  test("an officer's rows count only the bookings where the officer is the arresting officer", async () => {
    // ap-s2 is arrest-1's arresting officer and arrest-3's booking officer.
    expect(
      await buckets("agency_personnel_id = 'ap-s2'", "arrest_beat"),
    ).toEqual([
      ["beat-23", 1, 3, 2],
      ["beat-52", 1, 3, 2],
    ]);
    expect(await buckets("agency_personnel_id = 'ap-s2'", "year")).toEqual([
      ["2024", 1, 3, 2],
    ]);
    // ap-s1 is also arrest-1's transporting officer: arrest-1 counts once.
    expect(await buckets("agency_personnel_id = 'ap-s1'", "year")).toEqual([
      ["2024", 2, 3, 2],
    ]);
  });

  test("only a reached agency and its arresting officers have rows", async () => {
    expect(
      await rows(
        "select distinct agency_id, agency_personnel_id from public.site_arrest_breakdown order by agency_personnel_id nulls first",
      ),
    ).toEqual([
      { agency_id: "agency-s", agency_personnel_id: null },
      { agency_id: "agency-t", agency_personnel_id: null },
      { agency_id: "agency-s", agency_personnel_id: "ap-s1" },
      { agency_id: "agency-s", agency_personnel_id: "ap-s2" },
    ]);
  });

  test("a reached booking's arresting officer who is not reached with published true has no rows", async () => {
    // arrest-t and both of its arresting links are reached with published
    // true. ap-u is not in reached_record; ap-b is there with published false.
    expect(
      await rows(
        "select table_name, row_id, published from public.reached_record where row_id in ('arrest-t','link-t-u','link-t-b','ap-u','ap-b') order by row_id",
      ),
    ).toEqual([
      {
        table_name: "public.agency_personnel",
        row_id: "ap-b",
        published: false,
      },
      { table_name: "public.arrest", row_id: "arrest-t", published: true },
      {
        table_name: "public.arrest_agency_personnel",
        row_id: "link-t-b",
        published: true,
      },
      {
        table_name: "public.arrest_agency_personnel",
        row_id: "link-t-u",
        published: true,
      },
    ]);
    expect(
      await rows(
        "select count(*)::integer as n from public.site_arrest_breakdown where agency_personnel_id in ('ap-u','ap-b') or agency_id in ('agency-u','agency-b')",
      ),
    ).toEqual([{ n: 0 }]);
    // The agency's rows count the booking whoever its officers are.
    expect(await buckets(AGENCY_T, "beat_status")).toEqual([
      ["missing_arrest_location", 1, 0, 0],
    ]);
  });

  test("an estimate at the lower limit of the band with no upper limit is in that band", async () => {
    // Tract 0500 has an estimate of 150,000; band-6 starts at 150,000 and has
    // a null upper_limit.
    expect(await buckets(AGENCY_T, "income_band")).toEqual([
      ["band-6", 1, 0, 0],
    ]);
  });

  test("a booking on 2024-12-30 is in ISO week 2025-W01 and in the year 2024", async () => {
    expect(await buckets(AGENCY_T, "iso_week")).toEqual([
      ["2025-W01", 1, 0, 0],
    ]);
    expect(await buckets(AGENCY_T, "year")).toEqual([["2024", 1, 0, 0]]);
  });

  test("it is created with no data and has a unique index on its key", async () => {
    expect(
      await rows(
        "select indexdef from pg_indexes where schemaname = 'public' and tablename = 'site_arrest_breakdown'",
      ),
    ).toEqual([
      {
        indexdef:
          "CREATE UNIQUE INDEX site_arrest_breakdown_scope_bucket_idx ON public.site_arrest_breakdown USING btree (agency_id, agency_personnel_id, dimension, bucket) NULLS NOT DISTINCT",
      },
    ]);
    const fresh = await startIntakeDatabase();
    try {
      expect(
        (
          await fresh.query(
            "select ispopulated from pg_matviews where schemaname = 'public' and matviewname = 'site_arrest_breakdown'",
          )
        ).rows,
      ).toEqual([{ ispopulated: false }]);
    } finally {
      await fresh.stop();
    }
  }, 180_000);
});
