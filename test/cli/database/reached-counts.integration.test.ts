import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// Location counts and lists, licensing authorities, annotation links and
// federal branches after a refresh at as-of 2026-12-03 with a two-year filing
// period (publish-from-selected-agencies, design "The agency rule" and
// "Annotations"; 20261123200000_site_page_views.sql).
//
// /tx/test-county/
//   s-place/  agency-s: selected (p-s Current, licensed under l-held)
//             review r-reached names ap-s; review r-unreached names no one
//   q-place/  agency-c: selected (p-c Current, no cases)
//             agency-b: aged out (p-b Former, ended 2015)
//             agency-f: federal parent fa1, no staff, not selected
// Civil case cq links ap-s (agency-s) and ap-b (aged-out agency-b at q-place),
// so q-place reaches it only through an aged-out agency.
// /fl/f-county/f-place/  agency-g: federal office of fa1 (p-g Current), named
// by civil case cg and review rg.
// Licensing authority la-held has a license held by p-s; la-unreached at /mn/
// has none, so it is not reached.
let database: IntakeDatabase;

beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
    values
      ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
      ('lp-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
      ('lp-s','/tx/test-county/s-place/','place','S Place','lp-area','s-place',null),
      ('lp-q','/tx/test-county/q-place/','place','Q Place','lp-area','q-place',null),
      ('lp-mn','/mn/','state','Minnesota',null,'mn','MN'),
      ('lp-fl','/fl/','state','Florida',null,'fl','FL'),
      ('lp-fl-area','/fl/f-county/','administrative_area','F County','lp-fl','f-county',null),
      ('lp-g','/fl/f-county/f-place/','place','F Place','lp-fl-area','f-place',null);
    insert into public.state_filing_period(location_path_id,years,citation)
    values ('lp-tx',2,'Tex. Civ. Prac. & Rem. Code § 16.003');
    insert into public.federal_agency(id,name,slug)
    values ('fa1','Federal One','federal-one');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id,parent_federal_agency_id)
    values
      ('agency-s','Agency S','S Place','TX','1 St','00001',1,1,'agency-s','lp-s',null),
      ('agency-c','Agency C','Q Place','TX','2 St','00002',1,1,'agency-c','lp-q',null),
      ('agency-b','Agency B','Q Place','TX','3 St','00003',1,1,'agency-b','lp-q',null),
      ('agency-f','Agency F','Q Place','TX','4 St','00004',1,1,'agency-f','lp-q','fa1'),
      ('agency-g','Agency G','F Place','FL','5 St','00005',1,1,'agency-g','lp-g','fa1');
    insert into public.personnel(id,first_name,slug)
    values ('p-s','Sam','p-s'), ('p-c','Cy','p-c'), ('p-b','Bo','p-b'), ('p-g','Gus','p-g');
    insert into public.licensing_authority(id,name,location_path_id)
    values
      ('la-held','Texas Board','lp-tx'),
      ('la-unreached','Minnesota Board','lp-mn');
    insert into public.authority_license(id,licensing_authority_id,name)
    values
      ('al-held','la-held','Peace Officer'),
      ('al-unreached','la-unreached','Peace Officer');
    insert into public.license(id,personnel_id,authority_license_id,status)
    values ('l-held','p-s','al-held','Active');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,license_id,labels)
    values
      ('ap-s','agency-s','p-s','Officer','2016-01-01',null,'l-held','[]'),
      ('ap-c','agency-c','p-c','Officer','2020-01-01',null,null,'[]'),
      ('ap-b','agency-b','p-b','Officer','2010-01-01','2015-01-01',null,'[]'),
      ('ap-g','agency-g','p-g','Agent','2020-01-01',null,null,'[]');
    insert into public.civil_cases(id,title,cause_number,filed_date,claims_summary,slug,location_path_id)
    values
      ('cq','Roe v. S and B','1:02','2021-01-01','Claims.','roe-v-s-and-b','lp-q'),
      ('cg','Poe v. G','1:03','2022-01-01','Claims.','poe-v-g','lp-g');
    insert into public.civil_case_personnel(id,civil_case_id,agency_personnel_id)
    values ('ccp-s','cq','ap-s'), ('ccp-b','cq','ap-b'), ('ccp-g','cg','ap-g');
    insert into public.reviews(id,title,slug,location_path_id,incident_date,address)
    values
      ('r-reached','Traffic stop','traffic-stop','lp-s','2025-03-04T15:00:00Z','1 Main St'),
      ('r-unreached','Other stop','other-stop','lp-s','2025-03-04T16:00:00Z','2 Main St'),
      ('rg','Federal stop','federal-stop','lp-g','2025-04-01T16:00:00Z','3 Main St');
    insert into public.review_personnel(id,review_id,agency_personnel_id)
    values ('rp-s','r-reached','ap-s'), ('rp-g','rg','ap-g');
    insert into public.data_annotation_type(type,label) values ('warning','Warning');
    insert into public.data_annotation(id,subject_kind,subject_id,producer_namespace,producer_record_id,source_namespace,source_record_id,type,field,value,message,status,agency_id,links)
    values
      ('ann-s','Agency','agency-s','intake','n1','provider','s1','warning','name','"S"','Check the name.','active','agency-s',
       '[{"url":"/tx/test-county/s-place/agency-s/#staff","label":"Published"},{"url":"/tx/test-county/s-place/agency-s/personnel/page/2/","label":"Page two"},{"url":"/tx/test-county/q-place/agency-b/","label":"Aged out"}]'),
      ('ann-b','Agency','agency-b','intake','n2','provider','s2','warning','name','"B"','Check the name.','active','agency-b',
       '[{"url":"/tx/test-county/q-place/agency-b/","label":"Agency B"}]');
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

// The federal page's report and civil case counts beside the lengths of its
// reach-only reports/ and civil-cases/ lists.
async function federalCountsAndLists(): Promise<Record<string, unknown>[]> {
  return rows(`
    select
      page.report_count,
      page.civil_case_count,
      (
        select count(*)::int from public.site_civil_case_scope as scope
        where scope.scope_path = page.path
      ) as civil_case_list_length,
      (
        select count(distinct rp.review_id)::int
        from public.site_federal_branch as branch
        inner join public.agency_personnel as ap
          on branch.agency_id = ap.agency_id
        inner join public.review_personnel as rp
          on ap.id = rp.agency_personnel_id
        inner join public.reached_record as reached
          on reached.table_name = 'public.reviews'
          and rp.review_id = reached.row_id
          and reached.published
        where branch.federal_agency_id = page.federal_agency_id
      ) as report_list_length
    from public.site_federal_agency_page as page
  `);
}

describe("location reports", () => {
  test("an unreached review at a published place is not in its archive or counts", async () => {
    expect(
      await rows(
        "select status from public.page_path where path = '/tx/test-county/s-place/'",
      ),
    ).toEqual([{ status: "published" }]);
    expect(
      await rows(`
        select review_id from public.site_report_archive_report
        where archive_path = '/tx/test-county/s-place/reports/2025/03/04/'
      `),
    ).toEqual([{ review_id: "r-reached" }]);
    expect(
      await rows(`
        select report_count from public.site_report_archive_page
        where path = '/tx/test-county/s-place/reports/2025/03/04/'
      `),
    ).toEqual([{ report_count: 1 }]);
    expect(
      await rows(`
        select lp.path, count.report_count
        from public.site_location_count as count
        inner join public.location_path as lp
          on count.location_path_id = lp.location_path_id
        where lp.path like '/tx/%'
        order by lp.path
      `),
    ).toEqual([
      { path: "/tx/", report_count: 1 },
      { path: "/tx/test-county/", report_count: 1 },
      { path: "/tx/test-county/q-place/", report_count: 0 },
      { path: "/tx/test-county/s-place/", report_count: 1 },
    ]);
  });
});

describe("location civil cases", () => {
  test("a case linked to a place only through an aged-out agency is not in its list or count", async () => {
    expect(
      await rows(`
        select scope_path, scope_level from public.site_civil_case_scope
        where civil_case_id = 'cq' order by scope_path
      `),
    ).toEqual([
      { scope_path: "/personnel/p-b/", scope_level: "personnel" },
      { scope_path: "/personnel/p-s/", scope_level: "personnel" },
      { scope_path: "/tx/", scope_level: "state" },
      {
        scope_path: "/tx/test-county/",
        scope_level: "administrative_area",
      },
      { scope_path: "/tx/test-county/s-place/", scope_level: "place" },
      {
        scope_path: "/tx/test-county/s-place/agency-s/",
        scope_level: "agency",
      },
    ]);
    expect(
      await rows(`
        select lp.path, count.civil_case_count
        from public.site_location_count as count
        inner join public.location_path as lp
          on count.location_path_id = lp.location_path_id
        where lp.path like '/tx/%'
        order by lp.path
      `),
    ).toEqual([
      { path: "/tx/", civil_case_count: 1 },
      { path: "/tx/test-county/", civil_case_count: 1 },
      { path: "/tx/test-county/q-place/", civil_case_count: 0 },
      { path: "/tx/test-county/s-place/", civil_case_count: 1 },
    ]);
  });
});

describe("licensing authorities", () => {
  test("an unreached authority has no page or count rows", async () => {
    expect(
      await rows(
        "select licensing_authority_id, path from public.site_licensing_authority_page",
      ),
    ).toEqual([
      { licensing_authority_id: "la-held", path: "/tx/licensing-authority/" },
    ]);
    expect(
      await rows(
        "select distinct authority_path from public.site_licensing_authority_count",
      ),
    ).toEqual([{ authority_path: "/tx/licensing-authority/" }]);
  });
});

describe("annotations", () => {
  test("each annotation names its attachment's record, and keeps a link url only for a published path", async () => {
    expect(
      await rows(`
        select data_annotation_id, entity_kind, entity_id, links
        from public.site_annotation order by data_annotation_id
      `),
    ).toEqual([
      {
        data_annotation_id: "ann-b",
        entity_kind: "Agency",
        entity_id: "agency-b",
        links: [{ url: null, label: "Agency B" }],
      },
      {
        data_annotation_id: "ann-s",
        entity_kind: "Agency",
        entity_id: "agency-s",
        links: [
          {
            url: "/tx/test-county/s-place/agency-s/#staff",
            label: "Published",
          },
          { url: null, label: "Page two" },
          { url: null, label: "Aged out" },
        ],
      },
    ]);
    expect(
      await rows(
        "select status from public.page_path where path = '/tx/test-county/q-place/agency-b/'",
      ),
    ).toEqual([{ status: "aged_out" }]);
  });
});

describe("federal branches", () => {
  test("an agency with a federal parent and no staff is listed without a page", async () => {
    expect(
      await rows(`
        select agency_id, federal_agency_path, agency_path,
               current_personnel_count
        from public.site_federal_branch where agency_id = 'agency-f'
      `),
    ).toEqual([
      {
        agency_id: "agency-f",
        federal_agency_path: "/federal/federal-one/",
        agency_path: null,
        current_personnel_count: 0,
      },
    ]);
  });
});

describe("federal agency pages", () => {
  test("report and civil case counts equal the reach-only lists", async () => {
    expect(await federalCountsAndLists()).toEqual([
      {
        report_count: 1,
        civil_case_count: 1,
        civil_case_list_length: 1,
        report_list_length: 1,
      },
    ]);
    // In a rolled-back transaction, the office's case and review stay in
    // reached_record only with published false, as an aged-out pass leaves
    // them.
    await rolledBack(async () => {
      await database.query(`
        update public.reached_record set published = false
        where (table_name, row_id) in
          (('public.civil_cases', 'cg'), ('public.reviews', 'rg'))
      `);
      await database.query(`
        refresh materialized view public.site_federal_agency_page;
        refresh materialized view public.site_civil_case_scope;
      `);
      expect(await federalCountsAndLists()).toEqual([
        {
          report_count: 0,
          civil_case_count: 0,
          civil_case_list_length: 0,
          report_list_length: 0,
        },
      ]);
    });
  });
});
