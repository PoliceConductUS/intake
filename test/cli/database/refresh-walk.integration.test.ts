import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// public.refresh_site_projections(as_of) and the walk that fills
// public.reached_record (20261121000500_reached_record.sql,
// 20261123200000_site_page_views.sql), at as-of 2026-12-03 with a two-year
// filing period for /tx/.
//
// /tx/test-county/
//   s-place/  agency-s: selected (p-sx Current, licensed under l-held)
//   x-place/  agency-x: aged out (p-sx and p-x Former, ended 2015)
//   u-place/  agency-u: neither (p-u Unknown: start after as-of)
// Civil case cc-shared links ap-s-sx (agency-s) and ap-u (agency-u).
// Review r-reached names ap-s-sx; review r-unreached names no one.
// License l-unheld belongs to p-sx; no agency_personnel row references it.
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
      ('lp-u','/tx/test-county/u-place/','place','U Place','lp-area','u-place',null);
    insert into public.state_filing_period(location_path_id,years,citation)
    values ('lp-tx',2,'Tex. Civ. Prac. & Rem. Code § 16.003');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
    values
      ('agency-s','Agency S','S Place','TX','1 St','00001',1,1,'agency-s','lp-s'),
      ('agency-x','Agency X','X Place','TX','2 St','00002',1,1,'agency-x','lp-x'),
      ('agency-u','Agency U','U Place','TX','3 St','00003',1,1,'agency-u','lp-u');
    insert into public.agency_phone_numbers(id,agency_id,phone_number)
    values ('apn-s','agency-s','555-0100'), ('apn-x','agency-x','555-0101');
    insert into public.personnel(id,first_name,slug)
    values ('p-sx','Sam','p-sx'), ('p-x','Xan','p-x'), ('p-u','Uma','p-u');
    insert into public.licensing_authority(id,name,location_path_id)
    values ('la1','Texas Board','lp-tx');
    insert into public.authority_license(id,licensing_authority_id,name)
    values ('al1','la1','Peace Officer'), ('al2','la1','Jailer');
    insert into public.license(id,personnel_id,authority_license_id,status)
    values ('l-held','p-sx','al1','Active'), ('l-unheld','p-sx','al2','Active');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,license_id,labels)
    values
      ('ap-s-sx','agency-s','p-sx','Officer','2016-01-01',null,'l-held','[]'),
      ('ap-x-sx','agency-x','p-sx','Officer','2010-01-01','2015-01-01',null,'[]'),
      ('ap-x','agency-x','p-x','Officer','2010-01-01','2015-01-01',null,'[]'),
      ('ap-u','agency-u','p-u','Officer','2030-01-01',null,null,'[]');
    insert into public.civil_cases(id,title,cause_number,filed_date,claims_summary,slug,location_path_id)
    values ('cc-shared','Doe v. S and U','1:01','2020-01-01','Claims.','doe-v-s-and-u','lp-u');
    insert into public.civil_case_personnel(id,civil_case_id,agency_personnel_id)
    values ('ccp-s','cc-shared','ap-s-sx'), ('ccp-u','cc-shared','ap-u');
    insert into public.reviews(id,title,slug,location_path_id,incident_date,address)
    values
      ('r-reached','Traffic stop','traffic-stop','lp-s','2025-03-04T15:00:00Z','1 Main St'),
      ('r-unreached','Other stop','other-stop','lp-u','2025-03-05T15:00:00Z','2 Main St');
    insert into public.review_personnel(id,review_id,agency_personnel_id)
    values ('rp-s','r-reached','ap-s-sx');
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

async function reached(tableName: string, rowId: string): Promise<unknown> {
  const found = await rows(
    "select published from public.reached_record where table_name = $1 and row_id = $2",
    [tableName, rowId],
  );
  return found.length === 0 ? "absent" : found[0]!.published;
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

describe("the walk", () => {
  test("a person at a selected and an aged-out agency is published; a person at the aged-out agency only is not", async () => {
    expect(await reached("public.personnel", "p-sx")).toBe(true);
    expect(await reached("public.personnel", "p-x")).toBe(false);
    expect(await reached("public.agency", "agency-s")).toBe(true);
    expect(await reached("public.agency", "agency-x")).toBe(false);
    expect(await reached("public.agency_personnel", "ap-x-sx")).toBe(false);
  });

  test("a shared case is reached and the unselected agency is not", async () => {
    expect(await reached("public.civil_cases", "cc-shared")).toBe(true);
    expect(await reached("public.agency", "agency-u")).toBe("absent");
    expect(await reached("public.agency_personnel", "ap-u")).toBe("absent");
    expect(await reached("public.personnel", "p-u")).toBe("absent");
  });

  test("the place, area and state of a selected agency are reached", async () => {
    expect(await reached("public.location_path", "lp-s")).toBe(true);
    expect(await reached("public.location_path", "lp-area")).toBe(true);
    expect(await reached("public.location_path", "lp-tx")).toBe(true);
    expect(await reached("public.location_path", "lp-u")).toBe("absent");
  });

  test("the place arrives through agency_location_path_place_fkey alone", async () => {
    await rolledBack(async () => {
      await database.query(
        "delete from meta.approved_edge where constraint_name = 'agency_location_path_id_fkey'",
      );
      await database.query(
        "select public.refresh_site_projections('2026-12-03')",
      );
      expect(await reached("public.location_path", "lp-s")).toBe(true);
    });
  });

  test("a null license_id reaches no license", async () => {
    expect(await reached("public.license", "l-held")).toBe(true);
    expect(await reached("public.license", "l-unheld")).toBe("absent");
  });

  test("an agency's phone number carries the agency's published value", async () => {
    expect(await reached("public.agency_phone_numbers", "apn-s")).toBe(true);
    expect(await reached("public.agency_phone_numbers", "apn-x")).toBe(false);
  });

  test("a foreign key that is not approved is not followed", async () => {
    await rolledBack(async () => {
      await database.query(`
        alter table public.personnel
        add column test_review_id text references public.reviews (id);
        update public.personnel set test_review_id = 'r-unreached' where id = 'p-sx';
      `);
      await database.query(
        "select public.refresh_site_projections('2026-12-03')",
      );
      expect(await reached("public.personnel", "p-sx")).toBe(true);
      expect(await reached("public.reviews", "r-unreached")).toBe("absent");
    });
  });

  test("row_id is the primary key as text and table_name is schema-qualified", async () => {
    expect(
      await rows(
        "select distinct table_name from public.reached_record order by 1",
      ),
    ).toEqual(
      [
        "public.agency",
        "public.agency_personnel",
        "public.agency_phone_numbers",
        "public.authority_license",
        "public.civil_case_personnel",
        "public.civil_cases",
        "public.license",
        "public.licensing_authority",
        "public.location_path",
        "public.personnel",
        "public.review_personnel",
        "public.reviews",
      ].map((table_name) => ({ table_name })),
    );
  });
});

describe("site_refresh", () => {
  test("two refreshes leave one row with the later as-of and a later refreshed_at", async () => {
    await rolledBack(async () => {
      const first = (
        await rows(
          "select public.refresh_site_projections('2026-12-03') as refreshed_at",
        )
      )[0]!.refreshed_at as Date;
      // Within one transaction clock_timestamp() still advances.
      const second = (
        await rows(
          "select public.refresh_site_projections('2027-01-01') as refreshed_at",
        )
      )[0]!.refreshed_at as Date;
      expect(
        await rows(
          "select count(*)::integer as count, max(as_of)::text as as_of from public.site_refresh",
        ),
      ).toEqual([{ count: 1, as_of: "2027-01-01" }]);
      expect(second.getTime()).toBeGreaterThan(first.getTime());
    });
  });

  test("the zero-argument refresh does not exist", async () => {
    expect(
      await rows(
        "select p.oid::regprocedure::text as signature from pg_proc as p where p.proname = 'refresh_site_projections'",
      ),
    ).toEqual([{ signature: "refresh_site_projections(date)" }]);
  });

  test("a raising refresh keeps the previous site_refresh row and reached_record", async () => {
    const before = await rows(
      "select refreshed_at, as_of::text as as_of from public.site_refresh",
    );
    const reachedBefore = await rows(
      "select count(*)::integer as count from public.reached_record",
    );
    await database.query(
      "update public.reviews set incident_date = null where id = 'r-reached'",
    );
    try {
      await expect(
        database.query("select public.refresh_site_projections('2027-06-01')"),
      ).rejects.toThrow(/r-reached/);
    } finally {
      await database.query(
        "update public.reviews set incident_date = '2025-03-04T15:00:00Z' where id = 'r-reached'",
      );
    }
    expect(
      await rows(
        "select refreshed_at, as_of::text as as_of from public.site_refresh",
      ),
    ).toEqual(before);
    expect(
      await rows(
        "select count(*)::integer as count from public.reached_record",
      ),
    ).toEqual(reachedBefore);
  });
});

describe("assert_site_projections", () => {
  test("an unreached review with no incident date passes; a reached one raises", async () => {
    await rolledBack(async () => {
      await database.query(
        "update public.reviews set incident_date = null where id = 'r-unreached'",
      );
      await database.query(
        "select public.refresh_site_projections('2026-12-03')",
      );
      await database.query(
        "update public.reviews set incident_date = null where id = 'r-reached'",
      );
      await expect(
        database.query("select public.refresh_site_projections('2026-12-03')"),
      ).rejects.toThrow(
        /reviews in reached_record without an incident date: r-reached/,
      );
    });
  });

  test("an agency in reached_record at a place with no area parent raises naming it", async () => {
    await rolledBack(async () => {
      await database.query(`
        insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment)
        values ('lp-bad','/tx/bad-place/','place','Bad Place','lp-tx','bad-place');
        update public.agency set location_path_id = 'lp-bad' where id = 'agency-x';
      `);
      await expect(
        database.query("select public.refresh_site_projections('2026-12-03')"),
      ).rejects.toThrow(/agency-x/);
    });
  });
});

describe("materialized views", () => {
  test("the five count views are materialized", async () => {
    expect(
      await rows(`
        select c.relname, c.relkind::text as relkind
        from pg_class as c
        where c.relnamespace = 'public'::regnamespace
          and c.relname in ('site_agency_count', 'site_personnel_count',
            'site_federal_agency_count', 'site_personnel_state_count',
            'site_location_count')
        order by c.relname
      `),
    ).toEqual(
      [
        "site_agency_count",
        "site_federal_agency_count",
        "site_location_count",
        "site_personnel_count",
        "site_personnel_state_count",
      ].map((relname) => ({ relname, relkind: "m" })),
    );
  });

  test("the refresh refreshes every materialized view once, each after the views it reads, site_annotation last", async () => {
    const definition = String(
      (
        await rows(
          "select pg_get_functiondef('public.refresh_site_projections(date)'::regprocedure) as definition",
        )
      )[0]!.definition,
    );
    const order = [
      ...definition.matchAll(/refresh materialized view (public\.\w+)/g),
    ].map((match) => match[1]!);

    const materialized = (
      await rows(
        "select format('%I.%I', n.nspname, c.relname) as name from pg_class as c join pg_namespace as n on c.relnamespace = n.oid where c.relkind = 'm' and n.nspname = 'public' order by 1",
      )
    ).map((row) => String(row.name));
    expect([...order].sort()).toEqual(materialized);
    expect(order.at(-1)).toBe("public.site_annotation");

    // Direct reads between views, from each view's rewrite rule.
    const reads = await rows(`
      select distinct
        format('%I.%I', reader_ns.nspname, reader.relname) as reader,
        reader.relkind::text as reader_kind,
        format('%I.%I', read_ns.nspname, read.relname) as read,
        read.relkind::text as read_kind
      from pg_depend as d
      join pg_rewrite as rule on d.classid = 'pg_rewrite'::regclass and d.objid = rule.oid
      join pg_class as reader on rule.ev_class = reader.oid
      join pg_namespace as reader_ns on reader.relnamespace = reader_ns.oid
      join pg_class as read on d.refclassid = 'pg_class'::regclass and d.refobjid = read.oid
      join pg_namespace as read_ns on read.relnamespace = read_ns.oid
      where reader.oid <> read.oid
        and reader.relkind in ('v', 'm') and read.relkind in ('v', 'm')
        and reader_ns.nspname = 'public' and read_ns.nspname = 'public'
    `);
    const directReads = new Map<string, Set<string>>();
    const kind = new Map<string, string>();
    for (const row of reads) {
      const reader = String(row.reader);
      const read = String(row.read);
      kind.set(reader, String(row.reader_kind));
      kind.set(read, String(row.read_kind));
      if (!directReads.has(reader)) directReads.set(reader, new Set());
      directReads.get(reader)!.add(read);
    }
    // The materialized views a view reads, directly or through plain views.
    function materializedReads(view: string, seen = new Set<string>()) {
      const found = new Set<string>();
      for (const read of directReads.get(view) ?? []) {
        if (seen.has(read)) continue;
        seen.add(read);
        if (kind.get(read) === "m") found.add(read);
        else
          for (const inner of materializedReads(read, seen)) found.add(inner);
      }
      return found;
    }

    const pairs: string[] = [];
    for (const reader of materialized) {
      for (const read of materializedReads(reader)) {
        pairs.push(`${read} -> ${reader}`);
        expect(
          order.indexOf(read),
          `${read} is refreshed before ${reader}`,
        ).toBeLessThan(order.indexOf(reader));
      }
    }
    // The count views are read by page views, so the check has pairs.
    expect(pairs).toContain(
      "public.site_agency_count -> public.site_agency_page",
    );
  });
});
