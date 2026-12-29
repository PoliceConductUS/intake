import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  buildProfile,
  normalizeWorkbook,
  type ArrestRow,
  type BookingEnrichment,
  type NormalizedArrest,
} from "../../../sources/gov/irvingtx/arrests/arrest.js";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// site_arrest_coverage and site_arrest_breakdown against the values of
// arrest_profile and agency_arrest_profile, measure by measure
// (import-arrest-records task 4.1; design D4). Every value is synthetic.
//
// One set of workbook rows is read twice. `buildProfile` makes from it the
// `coverage` and `breakdowns` that the source writes to the two profile tables.
// The same bookings are inserted as arrest, incident, charge, offense and
// officer-link rows, and the views are refreshed. Each test fails when a view
// lacks the measure or counts it by another rule than the profile.
//
// The views were built before this file, so no test here was seen to fail
// first. What the views do differently from the profiles, by design D4:
// - a booking with no value in a dimension is in no row; the profiles count it
//   in the bucket "unknown" (owner, 2026-12-26);
// - a booking whose incidents have several beats, beat statuses or tracts
//   counts once in each; the profiles count it once, under a conflict status
//   (owner, 2026-12-27). Every booking here has one value, and
//   site-arrest-breakdown.integration.test.ts tests that rule;
// - `by_income_status`, `residential_income_by_tract` and `cells` have no row:
//   the income band is in place of the income status, the tract incomes are
//   `census_tract_household_income` rows, and a joint count is a `group by`.
//
// booking 1  Mon 2024-01-15 13:45, district D1, two rows, beat 52, tract 0100
//            badge 1001; charges A/THEFT/MC twice and B/OTHER/MB; two offenses
// booking 2  Sat 2024-03-02, no time, no district, no beat, no tract
//            badge 1001; no charge, no offense
// booking 3  Thu 2023-11-30 02:05, district D2, beat 23, tract 0200
//            badge 9999, which is no officer's; charge A/THEFT/MC; one offense
// booking 4  Mon 2024-12-30 23:10, district D1, beat 52, tract 0100
//            badge 1002; charges B/OTHER/MB and C/THEFT/MA; the same offense
//            row twice
const OFFICER_OF_BADGE: Record<string, string> = {
  "1001": "ap-s1",
  "1002": "ap-s2",
};

function arrestRow(
  bookingNo: string,
  badge: string,
  date: string,
  time: string,
  district: string,
): ArrestRow {
  return {
    Report_No: `R${bookingNo}`,
    Arrest_Date: date,
    Arrest_Time: time,
    Arr_Officer_Badge: badge,
    Arrest_Officer_Name: "SYNTHETIC,OFFICER",
    Booking_No: bookingNo,
    Booking_Name: "EXAMPLE,PERSON",
    Booking_Address: `${bookingNo} EXAMPLE ST`,
    "incident number": `I${bookingNo}`,
    "booking date": date,
    "booking time": "NULL",
    "arrest location": `${bookingNo} EXAMPLE RD`,
    District: district,
    "assisting officers": "NULL",
    "transporting officers": "NULL",
    "booking officer": "NULL",
  };
}

function enrichment(
  beat: string | null,
  tract: string | null,
): BookingEnrichment {
  return {
    beat,
    beatStatus: beat === null ? "missing_arrest_location" : "matched",
    incomeTract: tract,
    income: null,
    incomeStatus: tract === null ? "missing_residential_address" : "matched",
    arrestGeocode: null,
    homePoint: null,
  };
}

const ARREST_ROWS = [
  arrestRow("1", "1001", "2024-01-15", "13:45:00", "D1"),
  arrestRow("1", "1001", "2024-01-15", "13:45:00", "D1"),
  arrestRow("2", "1001", "2024-03-02", "NULL", "NULL"),
  arrestRow("3", "9999", "2023-11-30", "02:05:00", "D2"),
  arrestRow("4", "1002", "2024-12-30", "23:10:00", "D1"),
];
const BOOKING_ENRICHMENT: Record<string, BookingEnrichment> = {
  "1": enrichment("52", "48113000100"),
  "2": enrichment(null, null),
  "3": enrichment("23", "48113000200"),
  "4": enrichment("52", "48113000100"),
};
const charge = (bookingNo: string, code: string, text: string, level: string) =>
  ({
    Booking_No: bookingNo,
    Charge: code,
    Charge_Literal: text,
    Level: level,
  }) satisfies ArrestRow;
const CHARGE_ROWS = [
  charge("1", "A", "THEFT", "MC"),
  charge("1", "A", "THEFT", "MC"),
  charge("1", "B", "OTHER", "MB"),
  charge("3", "A", "THEFT", "MC"),
  charge("4", "B", "OTHER", "MB"),
  charge("4", "C", "THEFT", "MA"),
];
const offense = (bookingNo: string, code: string) =>
  ({
    Booking_No: bookingNo,
    Offense: code,
    Description: `SYNTHETIC ${code}`,
    Offenses: "1",
  }) satisfies ArrestRow;
const OFFENSE_ROWS = [
  offense("1", "X"),
  offense("1", "Y"),
  offense("3", "X"),
  offense("4", "X"),
  offense("4", "X"),
];

const { arrests } = normalizeWorkbook(
  ARREST_ROWS,
  CHARGE_ROWS,
  OFFENSE_ROWS,
  BOOKING_ENRICHMENT,
  ARREST_ROWS.map((row) => BOOKING_ENRICHMENT[row.Booking_No!]!),
);
const officerOf = (arrest: NormalizedArrest): string | undefined =>
  OFFICER_OF_BADGE[arrest.officers.arresting?.badge ?? ""];

// The profile of each scope, as the source builds it: the agency's from every
// booking, an officer's from the bookings the officer is the arresting officer
// of.
const SCOPES = [
  {
    name: "the agency",
    where: "agency_id = 'agency-s' and agency_personnel_id is null",
    profile: buildProfile(arrests),
  },
  ...["ap-s1", "ap-s2"].map((officer) => ({
    name: `officer ${officer}`,
    where: `agency_personnel_id = '${officer}'`,
    profile: buildProfile(
      arrests.filter((arrest) => officerOf(arrest) === officer),
    ),
  })),
];

// Each table of `breakdowns` that a view holds: its dimension and its count.
const TABLES: Record<string, [dimension: string, column: string]> = {
  by_year: ["year", "arrest_count"],
  by_month: ["month", "arrest_count"],
  by_iso_week: ["iso_week", "arrest_count"],
  by_day_of_week: ["day_of_week", "arrest_count"],
  by_hour: ["hour", "arrest_count"],
  by_source_district: ["source_district", "arrest_count"],
  by_arrest_beat: ["arrest_beat", "arrest_count"],
  by_beat_status: ["beat_status", "arrest_count"],
  by_residential_tract: ["residential_tract", "arrest_count"],
  arrests_by_level: ["charge_level", "arrest_count"],
  charge_rows_by_level: ["charge_level", "charge_row_count"],
  distinct_charge_records_by_level: [
    "charge_level",
    "distinct_charge_record_count",
  ],
  arrests_by_offense: ["charge_literal", "arrest_count"],
  charge_rows_by_offense: ["charge_literal", "charge_row_count"],
  distinct_charge_records_by_offense: [
    "charge_literal",
    "distinct_charge_record_count",
  ],
};
const TABLES_WITH_NO_ROW = [
  "by_income_status",
  "residential_income_by_tract",
  "cells",
];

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
    values ('agency-s','Agency S','A Place','TX','1 St','00001',1,1,'agency-s','lp-a');
    insert into public.personnel(id,first_name,slug)
    values ('p-1','Pat','p-1'), ('p-2','Sam','p-2');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,labels)
    values
      ('ap-s1','agency-s','p-1','Officer','2016-01-01',null,'[]'),
      ('ap-s2','agency-s','p-2','Officer','2016-01-01',null,'[]');
    insert into public.police_beat(id,agency_id,code,name,geometry)
    values
      ('beat-52','agency-s','52','Beat 52','{"type":"Polygon","coordinates":[]}'),
      ('beat-23','agency-s','23','Beat 23','{"type":"Polygon","coordinates":[]}');
  `);
  // The rows of each booking, as the source's records give them: a blank cell
  // is null, and an incident's beat is the `police_beat` row of its code.
  for (const arrest of arrests) {
    const id = `arrest-${arrest.bookingNo}`;
    const cell = (field: "Arrest_Date" | "Arrest_Time" | "District") =>
      arrest.fieldValues[field][0] || null;
    await database.query(
      `insert into public.arrest(id,agency_id,booking_number,arrest_date,arrest_time,source_district,source_row_count,data_source_values)
       values ($1,'agency-s',$2,$3,$4,$5,$6,
         jsonb_build_object('booking_number', jsonb_build_object(
           'value', $2::text, 'effective_value', $2::text,
           'source_namespace', 'test/synthetic/arrests', 'source_record_id', $2::text)))`,
      [
        id,
        arrest.bookingNo,
        cell("Arrest_Date"),
        cell("Arrest_Time"),
        cell("District"),
        arrest.sourceRowCount,
      ],
    );
    for (const [index, incident] of arrest.incidents.entries())
      await database.query(
        `insert into public.arrest_incident(id,arrest_id,source_ordinal,police_beat_id,beat_status,residential_tract_geoid,income_status)
         values ($1,$2,$3,(select id from public.police_beat where code = $4),$5,$6,$7)`,
        [
          `${id}-incident-${index + 1}`,
          id,
          index + 1,
          incident.enrichment.beat,
          incident.enrichment.beatStatus,
          incident.enrichment.incomeTract,
          incident.enrichment.incomeStatus,
        ],
      );
    for (const [index, row] of arrest.charges.entries())
      await database.query(
        `insert into public.arrest_charge(id,arrest_id,charge_code,charge_literal,charge_level,source_ordinal)
         values ($1,$2,$3,$4,$5,$6)`,
        [
          `${id}-charge-${index + 1}`,
          id,
          row.code,
          row.offense,
          row.level,
          index + 1,
        ],
      );
    for (const [index, row] of arrest.offenses.entries())
      await database.query(
        `insert into public.arrest_offense(id,arrest_id,offense_code,description,source_offenses,source_ordinal)
         values ($1,$2,$3,$4,$5,$6)`,
        [
          `${id}-offense-${index + 1}`,
          id,
          row.code,
          row.description,
          row.sourceOffenses,
          index + 1,
        ],
      );
    const officer = officerOf(arrest);
    if (officer !== undefined)
      await database.query(
        `insert into public.arrest_agency_personnel(id,arrest_id,agency_personnel_id,role,source_officer_name)
         values ($1,$2,$3,'arresting',$4)`,
        [`${id}-arresting`, id, officer, arrest.officers.arresting!.name],
      );
  }
  await database.query("select public.refresh_site_projections('2026-12-03')");
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  return (await database.query(sql)).rows;
}

// A profile table without its "unknown" bucket.
function withAValue(table: unknown): Record<string, number> {
  const { unknown: _, ...counted } = table as Record<string, number>;
  return counted;
}

describe("site_arrest_coverage and site_arrest_breakdown hold the measures of the arrest profiles", () => {
  test.each(SCOPES)(
    "$name has every coverage number of its profile",
    async ({ where, profile }) => {
      expect(
        await rows(`
          select
            arrest_count as "totalArrests",
            source_arrest_row_count as "sourceArrestRows",
            charge_row_count as "chargeRows",
            distinct_charge_record_count as "distinctChargeRecords",
            arrest_with_charge_count as "arrestsWithLinkedCharges",
            arrest_without_charge_count as "arrestsWithoutLinkedCharges",
            offense_row_count as "offenseRows",
            distinct_offense_record_count as "distinctOffenseRecords",
            arrest_with_offense_count as "arrestsWithLinkedOffenses",
            first_month as "firstMonth",
            last_month as "lastMonth"
          from public.site_arrest_coverage where ${where}`),
      ).toEqual([profile.coverage]);
    },
  );

  test("the agency's row has the number of bookings with no resolved officer, and an officer's row has none", async () => {
    // The transform adds `arrestsWithNoResolvedOfficer` to the agency's
    // profile: the bookings that are no officer's. Booking 3 is the one.
    expect(
      arrests.filter((arrest) => officerOf(arrest) === undefined),
    ).toHaveLength(1);
    expect(
      await rows(
        "select agency_personnel_id, arrest_without_officer_count from public.site_arrest_coverage order by agency_personnel_id nulls first",
      ),
    ).toEqual([
      { agency_personnel_id: null, arrest_without_officer_count: 1 },
      { agency_personnel_id: "ap-s1", arrest_without_officer_count: null },
      { agency_personnel_id: "ap-s2", arrest_without_officer_count: null },
    ]);
  });

  test.each(
    SCOPES.flatMap((scope) =>
      Object.keys(TABLES).map((table) => ({ ...scope, table })),
    ),
  )(
    "$name has the $table counts of its profile",
    async ({ where, profile, table }) => {
      const [dimension, column] = TABLES[table]!;
      // The profile names a beat by its code; the view by its `police_beat` ID.
      const found = await rows(`
        select coalesce(beat.code, breakdown.bucket) as bucket, breakdown.${column} as value
        from (select * from public.site_arrest_breakdown where ${where}) as breakdown
        left join public.police_beat as beat
          on breakdown.dimension = 'arrest_beat' and beat.id = breakdown.bucket
        where breakdown.dimension = '${dimension}'`);
      expect(
        Object.fromEntries(found.map((row) => [row.bucket, row.value])),
      ).toEqual(withAValue(profile.breakdowns[table]));
    },
  );

  test("a booking with no time, district, beat or tract is in the profile's unknown bucket and in no row of the view", async () => {
    // Booking 2 has none of the four.
    const { breakdowns } = SCOPES[0]!.profile;
    for (const table of [
      "by_hour",
      "by_source_district",
      "by_arrest_beat",
      "by_residential_tract",
    ])
      expect(breakdowns[table]).toMatchObject({ unknown: 1 });
    expect(
      await rows(
        "select count(*)::integer as n from public.site_arrest_breakdown where bucket is null or bucket = 'unknown'",
      ),
    ).toEqual([{ n: 0 }]);
  });

  test("every table of the profile is compared here or is one the views have no row for", () => {
    for (const { profile } of SCOPES)
      expect(Object.keys(profile.breakdowns).sort()).toEqual(
        [...Object.keys(TABLES), ...TABLES_WITH_NO_ROW].sort(),
      );
  });
});
