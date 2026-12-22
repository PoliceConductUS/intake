import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// public.page_path and the page views that read it
// (20261123200000_site_page_views.sql), at as-of 2026-12-03 with a two-year
// filing period for /tx/ and six years for /mn/. The refresh-walk fixture plus
// the case X/A/B/Q example of design "page_path" and a second state.
//
// /tx/test-county/
//   s-place/  agency-s: selected (p-sx Current, licensed under l-held)
//   x-place/  agency-x: aged out (p-sx and p-x Former, ended 2015)
//   u-place/  agency-u: neither (p-u Unknown: start after as-of)
//   q-place/  agency-c: selected (p-c Current, no cases; p-t Current, no
//             reviews or cases, two courses)
//             agency-b: aged out (p-b Former, ended 2015)
// /mn/m-county/m-place/  agency-m: selected (p-sx Current, no own cases)
// /federal/federal-one/  a federal agency with no offices
// Civil case cc-shared links ap-s-sx (agency-s) and ap-u (agency-u).
// Civil case cq (case X) links ap-s-sx (agency A = agency-s, elsewhere) and
// ap-b (aged-out agency B at place Q).
// Review r-reached names ap-s-sx; review r-unreached names no one.
// Courses (personnel_education): p-sx 120, p-t 2, p-b 2, p-u 2, p-c none.
let database: IntakeDatabase;

beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
    values
      ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
      ('lp-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
      ('lp-s','/tx/test-county/s-place/','place','S Place','lp-area','s-place',null),
      ('lp-x','/tx/test-county/x-place/','place','X Place','lp-area','x-place',null),
      ('lp-u','/tx/test-county/u-place/','place','U Place','lp-area','u-place',null),
      ('lp-q','/tx/test-county/q-place/','place','Q Place','lp-area','q-place',null),
      ('lp-mn','/mn/','state','Minnesota',null,'mn','MN'),
      ('lp-mn-area','/mn/m-county/','administrative_area','M County','lp-mn','m-county',null),
      ('lp-m','/mn/m-county/m-place/','place','M Place','lp-mn-area','m-place',null);
    insert into public.state_filing_period(location_path_id,years,citation)
    values
      ('lp-tx',2,'Tex. Civ. Prac. & Rem. Code § 16.003'),
      ('lp-mn',6,'Minn. Stat. § 541.05');
    insert into public.federal_agency(id,name,slug)
    values ('fa1','Federal One','federal-one');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
    values
      ('agency-s','Agency S','S Place','TX','1 St','00001',1,1,'agency-s','lp-s'),
      ('agency-x','Agency X','X Place','TX','2 St','00002',1,1,'agency-x','lp-x'),
      ('agency-u','Agency U','U Place','TX','3 St','00003',1,1,'agency-u','lp-u'),
      ('agency-c','Agency C','Q Place','TX','4 St','00004',1,1,'agency-c','lp-q'),
      ('agency-b','Agency B','Q Place','TX','5 St','00005',1,1,'agency-b','lp-q'),
      ('agency-m','Agency M','M Place','MN','6 St','00006',1,1,'agency-m','lp-m');
    insert into public.personnel(id,first_name,slug)
    values
      ('p-sx','Sam','p-sx'), ('p-x','Xan','p-x'), ('p-u','Uma','p-u'),
      ('p-c','Cy','p-c'), ('p-b','Bo','p-b'), ('p-t','Ty','p-t');
    insert into public.licensing_authority(id,name,location_path_id)
    values ('la1','Texas Board','lp-tx');
    insert into public.authority_license(id,licensing_authority_id,name)
    values ('al1','la1','Peace Officer');
    insert into public.license(id,personnel_id,authority_license_id,status)
    values ('l-held','p-sx','al1','Active');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,license_id,labels)
    values
      ('ap-s-sx','agency-s','p-sx','Officer','2016-01-01',null,'l-held','[]'),
      ('ap-x-sx','agency-x','p-sx','Officer','2010-01-01','2015-01-01',null,'[]'),
      ('ap-x','agency-x','p-x','Officer','2010-01-01','2015-01-01',null,'[]'),
      ('ap-u','agency-u','p-u','Officer','2030-01-01',null,null,'[]'),
      ('ap-c','agency-c','p-c','Officer','2020-01-01',null,null,'[]'),
      ('ap-b','agency-b','p-b','Officer','2010-01-01','2015-01-01',null,'[]'),
      ('ap-m-sx','agency-m','p-sx','Officer','2020-01-01',null,null,'[]'),
      ('ap-t','agency-c','p-t','Officer','2020-01-01',null,null,'[]');
    insert into public.civil_cases(id,title,cause_number,filed_date,claims_summary,slug,location_path_id)
    values
      ('cc-shared','Doe v. S and U','1:01','2020-01-01','Claims.','doe-v-s-and-u','lp-u'),
      ('cq','Roe v. A and B','1:02','2021-01-01','Claims.','roe-v-a-and-b','lp-q');
    insert into public.civil_case_personnel(id,civil_case_id,agency_personnel_id)
    values
      ('ccp-s','cc-shared','ap-s-sx'), ('ccp-u','cc-shared','ap-u'),
      ('ccp-q-a','cq','ap-s-sx'), ('ccp-q-b','cq','ap-b');
    insert into public.reviews(id,title,slug,location_path_id,incident_date,address)
    values
      ('r-reached','Traffic stop','traffic-stop','lp-s','2025-03-04T15:00:00Z','1 Main St'),
      ('r-unreached','Other stop','other-stop','lp-u','2025-03-05T15:00:00Z','2 Main St');
    insert into public.review_personnel(id,review_id,agency_personnel_id)
    values ('rp-s','r-reached','ap-s-sx');
    insert into public.personnel_education(id, personnel_id, name)
    select 'pe-sx-' || n, 'p-sx', 'Course ' || n from generate_series(1, 120) as n;
    insert into public.personnel_education(id, personnel_id, name)
    values
      ('pe-t-1','p-t','Course 1'), ('pe-t-2','p-t','Course 2'),
      ('pe-b-1','p-b','Course 1'), ('pe-b-2','p-b','Course 2'),
      ('pe-u-1','p-u','Course 1'), ('pe-u-2','p-u','Course 2');
  `);
  await database.query("select public.refresh_site_projections('2026-12-03')");
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

async function rows(
  sql: string,
  values?: readonly unknown[],
): Promise<Record<string, unknown>[]> {
  return (await database.query(sql, values)).rows;
}

// Runs fn in one transaction that is always rolled back.
async function rolledBack(fn: () => Promise<void>): Promise<void> {
  await database.query("begin");
  try {
    await fn();
  } finally {
    await database.query("rollback");
  }
}

async function status(path: string): Promise<unknown> {
  const found = await rows(
    "select status from public.page_path where path = $1",
    [path],
  );
  return found.length === 0 ? "absent" : found[0]!.status;
}

describe("page_path rows", () => {
  test("one row per page-table row in reached_record and per list route with rows", async () => {
    expect(
      await rows(`
        select path, page_type, entity_kind, entity_id, status
        from public.page_path order by path
      `),
    ).toEqual(
      [
        [
          "/civil-cases/doe-v-s-and-u/",
          "civil_case",
          "CivilCase",
          "cc-shared",
          "published",
        ],
        [
          "/civil-cases/roe-v-a-and-b/",
          "civil_case",
          "CivilCase",
          "cq",
          "published",
        ],
        [
          "/federal/federal-one/",
          "federal_agency",
          "FederalAgency",
          "fa1",
          "published",
        ],
        ["/mn/", "location", "LocationPath", "lp-mn", "published"],
        [
          "/mn/counties/",
          "location_list",
          "LocationPath",
          "lp-mn",
          "published",
        ],
        [
          "/mn/m-county/",
          "location",
          "LocationPath",
          "lp-mn-area",
          "published",
        ],
        [
          "/mn/m-county/m-place/",
          "location",
          "LocationPath",
          "lp-m",
          "published",
        ],
        [
          "/mn/m-county/m-place/agencies/",
          "location_list",
          "LocationPath",
          "lp-m",
          "published",
        ],
        [
          "/mn/m-county/m-place/agency-m/",
          "agency",
          "Agency",
          "agency-m",
          "published",
        ],
        [
          "/mn/m-county/m-place/agency-m/civil-cases/",
          "topic",
          "Agency",
          "agency-m",
          "published",
        ],
        [
          "/mn/m-county/m-place/agency-m/personnel/",
          "topic",
          "Agency",
          "agency-m",
          "published",
        ],
        [
          "/mn/m-county/places/",
          "location_list",
          "LocationPath",
          "lp-mn-area",
          "published",
        ],
        ["/personnel/p-b/", "personnel", "Personnel", "p-b", "aged_out"],
        [
          "/personnel/p-b/civil-cases/",
          "topic",
          "Personnel",
          "p-b",
          "aged_out",
        ],
        ["/personnel/p-b/training/", "topic", "Personnel", "p-b", "aged_out"],
        ["/personnel/p-c/", "personnel", "Personnel", "p-c", "published"],
        ["/personnel/p-sx/", "personnel", "Personnel", "p-sx", "published"],
        [
          "/personnel/p-sx/civil-cases/",
          "topic",
          "Personnel",
          "p-sx",
          "published",
        ],
        ["/personnel/p-sx/reports/", "topic", "Personnel", "p-sx", "published"],
        [
          "/personnel/p-sx/training/",
          "topic",
          "Personnel",
          "p-sx",
          "published",
        ],
        ["/personnel/p-t/", "personnel", "Personnel", "p-t", "published"],
        ["/personnel/p-t/training/", "topic", "Personnel", "p-t", "published"],
        ["/personnel/p-x/", "personnel", "Personnel", "p-x", "aged_out"],
        ["/tx/", "location", "LocationPath", "lp-tx", "published"],
        ["/tx/civil-cases/", "topic", "LocationPath", "lp-tx", "published"],
        [
          "/tx/counties/",
          "location_list",
          "LocationPath",
          "lp-tx",
          "published",
        ],
        [
          "/tx/licensing-authority/",
          "licensing_authority",
          "LicensingAuthority",
          "la1",
          "published",
        ],
        ["/tx/reports/", "topic", "LocationPath", "lp-tx", "published"],
        [
          "/tx/reports/2025/",
          "report_archive",
          "LocationPath",
          "lp-tx",
          "published",
        ],
        [
          "/tx/reports/2025/03/",
          "report_archive",
          "LocationPath",
          "lp-tx",
          "published",
        ],
        [
          "/tx/reports/2025/03/04/",
          "report_archive",
          "LocationPath",
          "lp-tx",
          "published",
        ],
        [
          "/tx/test-county/",
          "location",
          "LocationPath",
          "lp-area",
          "published",
        ],
        [
          "/tx/test-county/civil-cases/",
          "topic",
          "LocationPath",
          "lp-area",
          "published",
        ],
        [
          "/tx/test-county/places/",
          "location_list",
          "LocationPath",
          "lp-area",
          "published",
        ],
        [
          "/tx/test-county/q-place/",
          "location",
          "LocationPath",
          "lp-q",
          "published",
        ],
        [
          "/tx/test-county/q-place/agencies/",
          "location_list",
          "LocationPath",
          "lp-q",
          "published",
        ],
        [
          "/tx/test-county/q-place/agency-b/",
          "agency",
          "Agency",
          "agency-b",
          "aged_out",
        ],
        [
          "/tx/test-county/q-place/agency-b/civil-cases/",
          "topic",
          "Agency",
          "agency-b",
          "aged_out",
        ],
        [
          "/tx/test-county/q-place/agency-b/personnel/",
          "topic",
          "Agency",
          "agency-b",
          "aged_out",
        ],
        [
          "/tx/test-county/q-place/agency-c/",
          "agency",
          "Agency",
          "agency-c",
          "published",
        ],
        [
          "/tx/test-county/q-place/agency-c/personnel/",
          "topic",
          "Agency",
          "agency-c",
          "published",
        ],
        [
          "/tx/test-county/q-place/civil-cases/",
          "topic",
          "LocationPath",
          "lp-q",
          "aged_out",
        ],
        [
          "/tx/test-county/reports/",
          "topic",
          "LocationPath",
          "lp-area",
          "published",
        ],
        [
          "/tx/test-county/reports/2025/",
          "report_archive",
          "LocationPath",
          "lp-area",
          "published",
        ],
        [
          "/tx/test-county/reports/2025/03/",
          "report_archive",
          "LocationPath",
          "lp-area",
          "published",
        ],
        [
          "/tx/test-county/reports/2025/03/04/",
          "report_archive",
          "LocationPath",
          "lp-area",
          "published",
        ],
        [
          "/tx/test-county/s-place/",
          "location",
          "LocationPath",
          "lp-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/agencies/",
          "location_list",
          "LocationPath",
          "lp-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/agency-s/",
          "agency",
          "Agency",
          "agency-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/agency-s/civil-cases/",
          "topic",
          "Agency",
          "agency-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/agency-s/personnel/",
          "topic",
          "Agency",
          "agency-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/agency-s/reports/",
          "topic",
          "Agency",
          "agency-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/civil-cases/",
          "topic",
          "LocationPath",
          "lp-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/reports/",
          "topic",
          "LocationPath",
          "lp-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/reports/2025/",
          "report_archive",
          "LocationPath",
          "lp-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/reports/2025/03/",
          "report_archive",
          "LocationPath",
          "lp-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/reports/2025/03/04/",
          "report_archive",
          "LocationPath",
          "lp-s",
          "published",
        ],
        [
          "/tx/test-county/s-place/reports/2025/03/04/traffic-stop/",
          "report",
          "Review",
          "r-reached",
          "published",
        ],
        [
          "/tx/test-county/x-place/",
          "location",
          "LocationPath",
          "lp-x",
          "aged_out",
        ],
        [
          "/tx/test-county/x-place/agencies/",
          "location_list",
          "LocationPath",
          "lp-x",
          "aged_out",
        ],
        [
          "/tx/test-county/x-place/agency-x/",
          "agency",
          "Agency",
          "agency-x",
          "aged_out",
        ],
        [
          "/tx/test-county/x-place/agency-x/civil-cases/",
          "topic",
          "Agency",
          "agency-x",
          "aged_out",
        ],
        [
          "/tx/test-county/x-place/agency-x/personnel/",
          "topic",
          "Agency",
          "agency-x",
          "aged_out",
        ],
      ].map(([path, page_type, entity_kind, entity_id, status]) => ({
        path,
        page_type,
        entity_kind,
        entity_id,
        status,
      })),
    );
  });

  test("an aged-out agency's row is aged_out", async () => {
    expect(await status("/tx/test-county/x-place/agency-x/")).toBe("aged_out");
  });

  test("a person at the aged-out agency only has an aged_out row and is not listed on /personnel/", async () => {
    expect(await status("/personnel/p-x/")).toBe("aged_out");
    expect(
      await rows(
        "select personnel_id from public.site_personnel_listing order by 1",
      ),
    ).toEqual([
      { personnel_id: "p-c" },
      { personnel_id: "p-sx" },
      { personnel_id: "p-t" },
    ]);
  });

  test("a person with Current rows at selected agencies in two states counts once in each", async () => {
    expect(
      await rows(
        "select state_path, listed_personnel_count from public.site_personnel_state_count order by state_path",
      ),
    ).toEqual([
      { state_path: "/mn/", listed_personnel_count: 1 },
      { state_path: "/tx/", listed_personnel_count: 3 },
    ]);
  });

  test("a place's agencies/ list route exists for a selected agency's place and is published", async () => {
    expect(
      await rows(
        "select page_type, entity_kind, entity_id, status from public.page_path where path = '/tx/test-county/s-place/agencies/'",
      ),
    ).toEqual([
      {
        page_type: "location_list",
        entity_kind: "LocationPath",
        entity_id: "lp-s",
        status: "published",
      },
    ]);
  });

  test("case X linked to published agency A elsewhere and aged-out agency B at place Q gives Q/civil-cases/ aged_out", async () => {
    expect(await status("/tx/test-county/q-place/")).toBe("published");
    expect(await status("/tx/test-county/q-place/civil-cases/")).toBe(
      "aged_out",
    );
  });

  test("an agency with only cases from staff members' other agency_personnel rows has a civil-cases/ row", async () => {
    expect(
      await rows(
        "select agency_id, civil_case_id from public.site_agency_staff_other_civil_case order by 1, 2",
      ),
    ).toEqual([
      { agency_id: "agency-m", civil_case_id: "cc-shared" },
      { agency_id: "agency-m", civil_case_id: "cq" },
      { agency_id: "agency-x", civil_case_id: "cc-shared" },
      { agency_id: "agency-x", civil_case_id: "cq" },
    ]);
    expect(await status("/mn/m-county/m-place/agency-m/civil-cases/")).toBe(
      "published",
    );
  });

  test("a place with no review within has no reports/ row", async () => {
    expect(await status("/tx/test-county/x-place/reports/")).toBe("absent");
    expect(await status("/tx/test-county/q-place/reports/")).toBe("absent");
  });

  test("state_path, state_code and lastmod follow the page view rules", async () => {
    expect(
      await rows(`
        select path, state_path, state_code
        from public.page_path
        where path in (
          '/personnel/p-sx/', '/personnel/p-sx/training/',
          '/federal/federal-one/',
          '/tx/licensing-authority/', '/civil-cases/doe-v-s-and-u/',
          '/mn/m-county/m-place/agencies/'
        )
        order by path
      `),
    ).toEqual([
      {
        path: "/civil-cases/doe-v-s-and-u/",
        state_path: "/tx/",
        state_code: "TX",
      },
      { path: "/federal/federal-one/", state_path: null, state_code: null },
      {
        path: "/mn/m-county/m-place/agencies/",
        state_path: "/mn/",
        state_code: "MN",
      },
      // The headline agency is agency-m, the latest-started Current row.
      { path: "/personnel/p-sx/", state_path: "/mn/", state_code: "MN" },
      {
        path: "/personnel/p-sx/training/",
        state_path: "/mn/",
        state_code: "MN",
      },
      {
        path: "/tx/licensing-authority/",
        state_path: "/tx/",
        state_code: "TX",
      },
    ]);
    expect(
      await rows(
        "select path from public.page_path where lastmod is null order by path",
      ),
    ).toEqual([]);
  });

  test("a person in reached_record with courses has a training/ row with the person's status; a person with none, or outside reached_record, has none", async () => {
    expect(
      await rows(`
        select path, entity_id, status
        from public.page_path
        where path like '%/training/'
        order by path
      `),
    ).toEqual([
      {
        path: "/personnel/p-b/training/",
        entity_id: "p-b",
        status: "aged_out",
      },
      {
        path: "/personnel/p-sx/training/",
        entity_id: "p-sx",
        status: "published",
      },
      {
        path: "/personnel/p-t/training/",
        entity_id: "p-t",
        status: "published",
      },
    ]);
  });

  test("site_topic_page counts a published person's courses and leaves out aged-out training/ rows", async () => {
    expect(
      await rows(`
        select path, scope_path, scope_kind, topic, record_count
        from public.site_topic_page
        where topic = 'training'
        order by path
      `),
    ).toEqual([
      {
        path: "/personnel/p-sx/training/",
        scope_path: "/personnel/p-sx/",
        scope_kind: "personnel",
        topic: "training",
        record_count: 120,
      },
      {
        path: "/personnel/p-t/training/",
        scope_path: "/personnel/p-t/",
        scope_kind: "personnel",
        topic: "training",
        record_count: 2,
      },
    ]);
  });

  test("a training/ row's lastmod is the latest of the person's lastmod and their courses' updated_at and created_at; the person row's lastmod is unchanged", async () => {
    await rolledBack(async () => {
      await database.query(
        "update public.personnel set updated_at = '2026-01-01T00:00:00Z', created_at = '2026-01-01T00:00:00Z' where id = 'p-t'",
      );
      await database.query(
        "update public.agency_personnel set updated_at = '2026-01-01T00:00:00Z', created_at = '2026-01-01T00:00:00Z' where personnel_id = 'p-t'",
      );
      await database.query(
        "update public.agency set updated_at = '2026-01-01T00:00:00Z', created_at = '2026-01-01T00:00:00Z' where id = 'agency-c'",
      );
      await database.query(
        "update public.personnel_education set updated_at = '2026-01-01T00:00:00Z', created_at = '2026-01-01T00:00:00Z' where personnel_id = 'p-t'",
      );
      await database.query(
        "update public.personnel_education set updated_at = '2026-06-01T00:00:00Z' where id = 'pe-t-2'",
      );
      await database.query(
        "update public.personnel_education set created_at = '2026-03-01T00:00:00Z' where id = 'pe-t-1'",
      );
      await database.query(
        "select public.refresh_site_projections('2026-12-03')",
      );
      expect(
        await rows(`
          select path, lastmod
          from public.page_path
          where path like '/personnel/p-t/%'
          order by path
        `),
      ).toEqual([
        { path: "/personnel/p-t/", lastmod: new Date("2026-01-01T00:00:00Z") },
        {
          path: "/personnel/p-t/training/",
          lastmod: new Date("2026-06-01T00:00:00Z"),
        },
      ]);
      await database.query(
        "update public.personnel set updated_at = '2026-09-01T00:00:00Z' where id = 'p-t'",
      );
      await database.query(
        "select public.refresh_site_projections('2026-12-03')",
      );
      expect(
        await rows(
          "select lastmod from public.page_path where path = '/personnel/p-t/training/'",
        ),
      ).toEqual([{ lastmod: new Date("2026-09-01T00:00:00Z") }]);
      await database.query(
        "update public.personnel_education set created_at = '2026-10-01T00:00:00Z' where id = 'pe-t-1'",
      );
      await database.query(
        "select public.refresh_site_projections('2026-12-03')",
      );
      expect(
        await rows(
          "select lastmod from public.page_path where path = '/personnel/p-t/training/'",
        ),
      ).toEqual([{ lastmod: new Date("2026-10-01T00:00:00Z") }]);
    });
  });

  test("a reached licensing authority whose location is not a state makes the refresh raise naming it", async () => {
    await rolledBack(async () => {
      await database.query(
        "update public.licensing_authority set location_path_id = 'lp-area' where id = 'la1'",
      );
      await expect(
        database.query("select public.refresh_site_projections('2026-12-03')"),
      ).rejects.toThrow(
        /page_path rows without a path: LicensingAuthority la1/,
      );
    });
  });

  test("two rows with one path, one of them aged_out, make the refresh raise naming the path", async () => {
    await rolledBack(async () => {
      // Aged-out agency-x moves to S Place with the slug reports, so its
      // page claims S Place's published reports/ route.
      await database.query(
        "update public.agency set location_path_id = 'lp-s', slug = 'reports' where id = 'agency-x'",
      );
      await expect(
        database.query("select public.refresh_site_projections('2026-12-03')"),
      ).rejects.toThrow(/\/tx\/test-county\/s-place\/reports\//);
    });
  });
});

describe("page views", () => {
  // Page views that hold only published page_path rows: each view, its
  // page_type and, for a record page, its id column.
  const publishedViews = [
    ["site_agency_page", "agency", "agency_id"],
    ["site_location_page", "location", "location_path_id"],
    ["site_topic_page", "topic", null],
    ["site_report_archive_page", "report_archive", null],
  ] as const;

  // Page views that keep every PR #99 row and take path, state and lastmod
  // from the row's page_path row of either status (null when the record is
  // not in reached_record).
  const allRowViews = [
    ["site_personnel_page", "personnel", "personnel_id"],
    ["site_report_page", "report", "review_id"],
    ["site_civil_case_page", "civil_case", "civil_case_id"],
    ["site_federal_agency_page", "federal_agency", "federal_agency_id"],
    [
      "site_licensing_authority_page",
      "licensing_authority",
      "licensing_authority_id",
    ],
  ] as const;

  test.each(publishedViews)(
    "every row of %s has exactly one published page_path row",
    async (view, pageType, idColumn) => {
      const entityMatch =
        idColumn === null ? "" : `and page.entity_id = view_row.${idColumn}`;
      const [counts] = await rows(`
        select
          count(*)::integer as view_rows,
          count(*) filter (
            where (
              select count(*)
              from public.page_path as page
              where
                page.path = view_row.path
                and page.page_type = '${pageType}'
                and page.status = 'published'
                ${entityMatch}
            ) = 1
          )::integer as matched_rows
        from public.${view} as view_row
      `);
      expect(counts!.view_rows).toBeGreaterThan(0);
      expect(counts!.matched_rows).toBe(counts!.view_rows);
    },
  );

  test.each(publishedViews)(
    "every published page_path row of %s's page_type has a row there",
    async (view, pageType) => {
      expect(
        await rows(`
          select page.path
          from public.page_path as page
          left join public.${view} as view_row on page.path = view_row.path
          where
            page.page_type = '${pageType}'
            and page.status = 'published'
            and view_row.path is null
        `),
      ).toEqual([]);
    },
  );

  test.each(allRowViews)(
    "every page_path row of %s's page_type, of either status, has exactly one row there with its path",
    async (view, pageType, idColumn) => {
      const [counts] = await rows(`
        select
          count(*)::integer as page_rows,
          count(*) filter (
            where (
              select count(*)
              from public.${view} as view_row
              where
                view_row.${idColumn} = page.entity_id
                and view_row.path = page.path
                and view_row.lastmod is not distinct from page.lastmod
            ) = 1
          )::integer as matched_rows
        from public.page_path as page
        where page.page_type = '${pageType}'
      `);
      expect(counts!.page_rows).toBeGreaterThan(0);
      expect(counts!.matched_rows).toBe(counts!.page_rows);
    },
  );

  test.each(allRowViews)(
    "a row of %s has a path exactly when its record has a page_path row",
    async (view, pageType, idColumn) => {
      expect(
        await rows(`
          select view_row.${idColumn} as id
          from public.${view} as view_row
          left join public.page_path as page
            on
              page.page_type = '${pageType}'
              and page.entity_id = view_row.${idColumn}
          where (view_row.path is null) <> (page.path is null)
        `),
      ).toEqual([]);
    },
  );

  test("record page views keep rows outside reached_record and aged_out rows", async () => {
    expect(
      await rows(
        "select personnel_id, path from public.site_personnel_page order by 1",
      ),
    ).toEqual([
      { personnel_id: "p-b", path: "/personnel/p-b/" },
      { personnel_id: "p-c", path: "/personnel/p-c/" },
      { personnel_id: "p-sx", path: "/personnel/p-sx/" },
      { personnel_id: "p-t", path: "/personnel/p-t/" },
      { personnel_id: "p-u", path: null },
      { personnel_id: "p-x", path: "/personnel/p-x/" },
    ]);
    expect(
      await rows(
        "select review_id, path from public.site_report_page order by 1",
      ),
    ).toEqual([
      {
        review_id: "r-reached",
        path: "/tx/test-county/s-place/reports/2025/03/04/traffic-stop/",
      },
      { review_id: "r-unreached", path: null },
    ]);
  });

  test("page views take path, state and lastmod from page_path", async () => {
    expect(
      await rows(`
        select view_row.path
        from public.site_agency_page as view_row
        inner join public.page_path as page on view_row.path = page.path
        where
          view_row.state_path is distinct from page.state_path
          or view_row.state_code is distinct from page.state_code
          or view_row.lastmod is distinct from page.lastmod
      `),
    ).toEqual([]);
  });

  test("an aged-out agency has no agency page and its roster rows have no agency path", async () => {
    expect(
      await rows(
        "select agency_id from public.site_agency_page order by agency_id",
      ),
    ).toEqual([
      { agency_id: "agency-c" },
      { agency_id: "agency-m" },
      { agency_id: "agency-s" },
    ]);
    expect(
      await rows(
        "select agency_personnel_id, agency_path from public.site_assignment where personnel_id = 'p-sx' order by 1",
      ),
    ).toEqual([
      {
        agency_personnel_id: "ap-m-sx",
        agency_path: "/mn/m-county/m-place/agency-m/",
      },
      {
        agency_personnel_id: "ap-s-sx",
        agency_path: "/tx/test-county/s-place/agency-s/",
      },
      { agency_personnel_id: "ap-x-sx", agency_path: null },
    ]);
  });

  test("a case page lists every linked person, with no path for a person without a page", async () => {
    expect(
      await rows(`
        select civil_case_personnel_id, full_name, personnel_path, agency_path
        from public.site_civil_case_personnel
        where civil_case_id = 'cc-shared' order by 1
      `),
    ).toEqual([
      {
        civil_case_personnel_id: "ccp-s",
        full_name: "Sam",
        personnel_path: "/personnel/p-sx/",
        agency_path: "/tx/test-county/s-place/agency-s/",
      },
      {
        civil_case_personnel_id: "ccp-u",
        full_name: "Uma",
        personnel_path: null,
        agency_path: null,
      },
    ]);
  });
});

// Federal Two has office-one at S Place and office-two at M Place. p-f1 has a
// Current row at each office and p-f2 a Former row at office-two, so the
// offices have two people, one of them Current. Review r-fed names ap-f1 and
// civil case cc-fed links ap-f2. Federal Three's only office has a person and
// no review or case.
async function withFederalOffices(fn: () => Promise<void>): Promise<void> {
  await rolledBack(async () => {
    await database.query(`
      insert into public.federal_agency(id,name,slug)
      values ('fa2','Federal Two','federal-two'), ('fa3','Federal Three','federal-three');
      insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id,parent_federal_agency_id)
      values
        ('office-1','Office One','S Place','TX','7 St','00007',1,1,'office-one','lp-s','fa2'),
        ('office-2','Office Two','M Place','MN','8 St','00008',1,1,'office-two','lp-m','fa2'),
        ('office-3','Office Three','S Place','TX','9 St','00009',1,1,'office-three','lp-s','fa3');
      insert into public.personnel(id,first_name,slug)
      values ('p-f1','Fay','p-f1'), ('p-f2','Flo','p-f2'), ('p-f3','Fin','p-f3');
      insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,labels)
      values
        ('ap-f1','office-1','p-f1','Agent','2020-01-01',null,'[]'),
        ('ap-f2','office-2','p-f1','Agent','2021-01-01',null,'[]'),
        ('ap-f3','office-2','p-f2','Agent','2010-01-01','2015-01-01','[]'),
        ('ap-f4','office-3','p-f3','Agent','2020-01-01',null,'[]');
      insert into public.reviews(id,title,slug,location_path_id,incident_date,address)
      values ('r-fed','Federal stop','federal-stop','lp-s','2025-04-01T15:00:00Z','3 Main St');
      insert into public.review_personnel(id,review_id,agency_personnel_id)
      values ('rp-fed','r-fed','ap-f1');
      insert into public.civil_cases(id,title,cause_number,filed_date,claims_summary,slug,location_path_id)
      values ('cc-fed','Poe v. Federal Two','1:03','2022-01-01','Claims.','poe-v-federal-two','lp-m');
      insert into public.civil_case_personnel(id,civil_case_id,agency_personnel_id)
      values ('ccp-fed','cc-fed','ap-f2');
    `);
    await database.query(
      "select public.refresh_site_projections('2026-12-03')",
    );
    await fn();
  });
}

describe("federal agency topic routes", () => {
  test("a federal agency has a published topic row for each topic its offices have reached rows for, and none for an empty topic", async () => {
    await withFederalOffices(async () => {
      expect(
        await rows(`
          select
            topic.path, topic.page_type, topic.entity_kind, topic.entity_id,
            topic.state_path, topic.state_code, topic.status,
            topic.lastmod = owner.lastmod as owner_lastmod
          from public.page_path as topic
          inner join public.page_path as owner
            on
              owner.entity_id = topic.entity_id
              and owner.page_type = 'federal_agency'
          where topic.entity_kind = 'FederalAgency' and topic.page_type = 'topic'
          order by topic.path
        `),
      ).toEqual(
        [
          ["/federal/federal-three/personnel/", "fa3"],
          ["/federal/federal-two/civil-cases/", "fa2"],
          ["/federal/federal-two/personnel/", "fa2"],
          ["/federal/federal-two/reports/", "fa2"],
        ].map(([path, entity_id]) => ({
          path,
          page_type: "topic",
          entity_kind: "FederalAgency",
          entity_id,
          state_path: null,
          state_code: null,
          status: "published",
          owner_lastmod: true,
        })),
      );
      for (const topic of ["personnel", "reports", "civil-cases"]) {
        expect(await status(`/federal/federal-one/${topic}/`)).toBe("absent");
      }
    });
  });

  test("site_federal_agency_page counts each person at its offices once, as site_agency_count does for an agency", async () => {
    await withFederalOffices(async () => {
      expect(
        await rows(`
          select federal_agency_id, personnel_count, current_personnel_count
          from public.site_federal_agency_page order by 1
        `),
      ).toEqual([
        {
          federal_agency_id: "fa1",
          personnel_count: 0,
          current_personnel_count: 0,
        },
        {
          federal_agency_id: "fa2",
          personnel_count: 2,
          current_personnel_count: 1,
        },
        {
          federal_agency_id: "fa3",
          personnel_count: 1,
          current_personnel_count: 1,
        },
      ]);
    });
  });

  test("site_topic_page holds the federal topic rows with the federal agency page's counts", async () => {
    await withFederalOffices(async () => {
      expect(
        await rows(`
          select path, scope_path, scope_kind, topic, record_count
          from public.site_topic_page
          where scope_kind = 'federal_agency'
          order by path
        `),
      ).toEqual([
        {
          path: "/federal/federal-three/personnel/",
          scope_path: "/federal/federal-three/",
          scope_kind: "federal_agency",
          topic: "personnel",
          record_count: 1,
        },
        {
          path: "/federal/federal-two/civil-cases/",
          scope_path: "/federal/federal-two/",
          scope_kind: "federal_agency",
          topic: "civil-cases",
          record_count: 1,
        },
        {
          path: "/federal/federal-two/personnel/",
          scope_path: "/federal/federal-two/",
          scope_kind: "federal_agency",
          topic: "personnel",
          record_count: 2,
        },
        {
          path: "/federal/federal-two/reports/",
          scope_path: "/federal/federal-two/",
          scope_kind: "federal_agency",
          topic: "reports",
          record_count: 1,
        },
      ]);
    });
  });
});
