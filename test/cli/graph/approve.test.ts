import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { approveGraph } from "../../../src/cli/graph/approve.js";
import { startMigratedDatabase } from "../../../src/cli/database/migrated-postgres.js";

// graph approve against a copy of the branch's migrations without any
// *_approve_graph.sql, so the first run must approve every edge
// (publish-from-selected-agencies, design "The approved graph").
const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../supabase/migrations", import.meta.url),
);

let migrationsDir: string | undefined;
let first: Awaited<ReturnType<typeof approveGraph>>;
let second: Awaited<ReturnType<typeof approveGraph>>;
let approvedEqualsDerived: { missing: number; extra: number };
let notEdgeConstraintNames: string[];

beforeAll(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "graph-approve-"));
  migrationsDir = dir;
  await cp(MIGRATIONS_DIR, dir, {
    recursive: true,
    filter: (source) => !source.endsWith("_approve_graph.sql"),
  });

  first = await approveGraph({
    migrationsDir: dir,
    now: new Date("2099-01-02T03:04:05Z"),
  });
  second = await approveGraph({
    migrationsDir: dir,
    now: new Date("2099-01-02T03:04:06Z"),
  });

  const database = await startMigratedDatabase(dir);
  const client = new pg.Client({
    connectionString: database.connectionString,
  });
  await client.connect();
  try {
    const comparison = await client.query<{ missing: number; extra: number }>(
      `select
        (select count(*)::int from (
          select * from meta.check_graph()
          except
          select constraint_name, from_table, to_table, key_table,
            key_columns, referenced_columns, distance
          from meta.approved_edge
        ) as derived_only) as missing,
        (select count(*)::int from (
          select constraint_name, from_table, to_table, key_table,
            key_columns, referenced_columns, distance
          from meta.approved_edge
          except
          select * from meta.check_graph()
        ) as approved_only) as extra`,
    );
    approvedEqualsDerived = comparison.rows[0]!;
    // design "The graph today", "Not edges": agency.parent_federal_agency_id
    // and reviews.location_path_id.
    const names = await client.query<{ conname: string }>(
      `select con.conname::text as conname
      from pg_catalog.pg_constraint as con
      inner join pg_catalog.pg_attribute as attribute
        on con.conrelid = attribute.attrelid
        and attribute.attnum = con.conkey[1]
      where con.contype = 'f'
        and cardinality(con.conkey) = 1
        and (
          (con.conrelid = 'public.agency'::regclass
            and attribute.attname = 'parent_federal_agency_id')
          or (con.conrelid = 'public.reviews'::regclass
            and attribute.attname = 'location_path_id')
        )
      order by 1`,
    );
    notEdgeConstraintNames = names.rows.map((row) => row.conname);
  } finally {
    await client.end();
    await database.stop();
  }
}, 600_000);

afterAll(async () => {
  if (migrationsDir !== undefined) {
    await rm(migrationsDir, { recursive: true, force: true });
  }
});

test("the first run writes one migration of only delete and insert statements", async () => {
  expect(first.migrationPath).toBe(
    path.join(migrationsDir!, "20990102030405_approve_graph.sql"),
  );
  const written = (await readdir(migrationsDir!)).filter((name) =>
    name.endsWith("_approve_graph.sql"),
  );
  expect(written).toEqual(["20990102030405_approve_graph.sql"]);

  const sql = (await readFile(first.migrationPath!, "utf8")).replace(
    /--.*$/gm,
    "",
  );
  const statements = sql
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
  expect(statements.length).toBeGreaterThan(0);
  for (const statement of statements) {
    expect(statement).toMatch(
      /^(insert into|delete from) meta\.approved_edge\b/,
    );
  }
});

test("after the first migration, meta.approved_edge equals meta.check_graph()", () => {
  expect(approvedEqualsDerived).toEqual({ missing: 0, extra: 0 });
});

test("a second run writes no migration", async () => {
  expect(second.migrationPath).toBeNull();
  const written = (await readdir(migrationsDir!)).filter((name) =>
    name.endsWith("_approve_graph.sql"),
  );
  expect(written).toEqual(["20990102030405_approve_graph.sql"]);
});

test("nonEdges lists the foreign keys that are not edges", () => {
  expect(notEdgeConstraintNames).toHaveLength(2);
  for (const name of notEdgeConstraintNames) {
    expect(first.nonEdges).toContain(name);
    expect(second.nonEdges).toContain(name);
  }
});
