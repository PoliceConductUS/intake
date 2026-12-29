import { afterAll, beforeAll, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// meta.catalog and meta.check_graph() (20261121000300_meta_graph.sql) against
// the schema every migration builds. The expected edges are design §"The graph
// today" (publish-from-selected-agencies), written out literally.
let database: IntakeDatabase;

beforeAll(async () => {
  database = await startIntakeDatabase();
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

type Edge = {
  constraint_name: string;
  from_table: string;
  to_table: string;
  key_table: string;
  key_columns: string[];
  referenced_columns: string[];
  distance: number;
};

function edge(
  constraint_name: string,
  from: string,
  to: string,
  key: string,
  key_columns: string[],
  referenced_columns: string[],
  distance: number,
): Edge {
  return {
    constraint_name,
    from_table: `public.${from}`,
    to_table: `public.${to}`,
    key_table: `public.${key}`,
    key_columns,
    referenced_columns,
    distance,
  };
}

const ID = ["id"];
const LP = ["location_path_id"];

const GRAPH_TODAY: Edge[] = [
  // distance 1
  edge(
    "agency_officers_agency_id_fkey",
    "agency",
    "agency_personnel",
    "agency_personnel",
    ["agency_id"],
    ID,
    1,
  ),
  edge(
    "agency_phone_numbers_agency_id_fkey",
    "agency",
    "agency_phone_numbers",
    "agency_phone_numbers",
    ["agency_id"],
    ID,
    1,
  ),
  edge(
    "agency_arrest_profile_agency_id_fkey",
    "agency",
    "agency_arrest_profile",
    "agency_arrest_profile",
    ["agency_id"],
    ID,
    1,
  ),
  edge(
    "arrest_agency_id_fkey",
    "agency",
    "arrest",
    "arrest",
    ["agency_id"],
    ID,
    1,
  ),
  edge(
    "police_beat_agency_id_fkey",
    "agency",
    "police_beat",
    "police_beat",
    ["agency_id"],
    ID,
    1,
  ),
  edge(
    "agency_location_path_id_fkey",
    "agency",
    "location_path",
    "agency",
    LP,
    LP,
    1,
  ),
  edge(
    "agency_location_path_place_fkey",
    "agency",
    "location_path",
    "agency",
    ["location_path_id", "location_path_level"],
    ["location_path_id", "level"],
    1,
  ),
  edge(
    "location_path_parent_location_path_id_fkey",
    "location_path",
    "location_path",
    "location_path",
    ["parent_location_path_id"],
    LP,
    1,
  ),
  // distance 2
  edge(
    "agency_officers_officer_id_fkey",
    "agency_personnel",
    "personnel",
    "agency_personnel",
    ["personnel_id"],
    ID,
    2,
  ),
  edge(
    "agency_officers_license_id_fkey",
    "agency_personnel",
    "license",
    "agency_personnel",
    ["license_id"],
    ID,
    2,
  ),
  edge(
    "review_officers_agency_officer_id_fkey",
    "agency_personnel",
    "review_personnel",
    "review_personnel",
    ["agency_personnel_id"],
    ID,
    2,
  ),
  edge(
    "civil_case_officers_agency_officer_id_fkey",
    "agency_personnel",
    "civil_case_personnel",
    "civil_case_personnel",
    ["agency_personnel_id"],
    ID,
    2,
  ),
  edge(
    "coverage_link_agency_officers_agency_officer_id_fkey",
    "agency_personnel",
    "coverage_link_agency_personnel",
    "coverage_link_agency_personnel",
    ["agency_personnel_id"],
    ID,
    2,
  ),
  edge(
    "arrest_profile_agency_personnel_id_fkey",
    "agency_personnel",
    "arrest_profile",
    "arrest_profile",
    ["agency_personnel_id"],
    ID,
    2,
  ),
  edge(
    "arrest_agency_personnel_agency_personnel_id_fkey",
    "agency_personnel",
    "arrest_agency_personnel",
    "arrest_agency_personnel",
    ["agency_personnel_id"],
    ID,
    2,
  ),
  edge(
    "arrest_agency_personnel_arrest_id_fkey",
    "arrest",
    "arrest_agency_personnel",
    "arrest_agency_personnel",
    ["arrest_id"],
    ID,
    2,
  ),
  edge(
    "arrest_charge_arrest_id_fkey",
    "arrest",
    "arrest_charge",
    "arrest_charge",
    ["arrest_id"],
    ID,
    2,
  ),
  edge(
    "arrest_incident_arrest_id_fkey",
    "arrest",
    "arrest_incident",
    "arrest_incident",
    ["arrest_id"],
    ID,
    2,
  ),
  edge(
    "arrest_incident_police_beat_id_fkey",
    "police_beat",
    "arrest_incident",
    "arrest_incident",
    ["police_beat_id"],
    ID,
    2,
  ),
  edge(
    "arrest_offense_arrest_id_fkey",
    "arrest",
    "arrest_offense",
    "arrest_offense",
    ["arrest_id"],
    ID,
    2,
  ),
  // distance 3
  edge(
    "review_officers_review_id_fkey",
    "review_personnel",
    "reviews",
    "review_personnel",
    ["review_id"],
    ID,
    3,
  ),
  edge(
    "civil_case_officers_civil_case_id_fkey",
    "civil_case_personnel",
    "civil_cases",
    "civil_case_personnel",
    ["civil_case_id"],
    ID,
    3,
  ),
  edge(
    "coverage_link_agency_officers_coverage_link_id_fkey",
    "coverage_link_agency_personnel",
    "coverage_links",
    "coverage_link_agency_personnel",
    ["coverage_link_id"],
    ID,
    3,
  ),
  edge(
    "personnel_education_personnel_id_fkey",
    "personnel",
    "personnel_education",
    "personnel_education",
    ["personnel_id"],
    ID,
    3,
  ),
  edge(
    "personnel_photo_personnel_id_fkey",
    "personnel",
    "personnel_photo",
    "personnel_photo",
    ["personnel_id"],
    ID,
    3,
  ),
  edge(
    "license_action_license_id_fkey",
    "license",
    "license_action",
    "license_action",
    ["license_id"],
    ID,
    3,
  ),
  edge(
    "license_authority_license_id_fkey",
    "license",
    "authority_license",
    "license",
    ["authority_license_id"],
    ID,
    3,
  ),
  // distance 4
  edge(
    "authority_license_licensing_authority_id_fkey",
    "authority_license",
    "licensing_authority",
    "authority_license",
    ["licensing_authority_id"],
    ID,
    4,
  ),
  edge(
    "review_links_review_id_fkey",
    "reviews",
    "review_links",
    "review_links",
    ["review_id"],
    ID,
    4,
  ),
  edge(
    "review_links_civil_case_id_fkey",
    "civil_cases",
    "review_links",
    "review_links",
    ["civil_case_id"],
    ID,
    4,
  ),
  edge(
    "civil_case_links_civil_case_id_fkey",
    "civil_cases",
    "civil_case_links",
    "civil_case_links",
    ["civil_case_id"],
    ID,
    4,
  ),
];

function byConstraint(a: Edge, b: Edge): number {
  return a.constraint_name.localeCompare(b.constraint_name);
}

async function checkGraph(): Promise<Edge[]> {
  const { rows } = await database.query(
    `select constraint_name, from_table, to_table, key_table, key_columns,
            referenced_columns, distance
       from meta.check_graph()`,
  );
  return rows.map((row) => ({
    constraint_name: String(row.constraint_name),
    from_table: String(row.from_table),
    to_table: String(row.to_table),
    key_table: String(row.key_table),
    key_columns: row.key_columns as string[],
    referenced_columns: row.referenced_columns as string[],
    distance: Number(row.distance),
  }));
}

// Runs setup in a transaction that is always rolled back, so a table or
// catalog row that makes check_graph raise does not reach other tests.
async function expectCheckGraphToRaise(
  setup: string,
  message: RegExp,
): Promise<void> {
  await database.query("begin");
  try {
    await database.query(setup);
    await expect(checkGraph()).rejects.toThrow(message);
  } finally {
    await database.query("rollback");
  }
}

test("check_graph returns exactly the edges and distances of the graph today", async () => {
  expect((await checkGraph()).sort(byConstraint)).toEqual(
    [...GRAPH_TODAY].sort(byConstraint),
  );
});

test("agency and federal_agency are the roots", async () => {
  const { rows } = await database.query(
    `select table_name from meta.catalog
      where column_name = '' and properties ->> 'graph' = 'root'
      order by table_name`,
  );
  expect(rows.map((row) => row.table_name)).toEqual([
    "agency",
    "federal_agency",
  ]);
});

test("a table with no role raises naming it", async () => {
  await expectCheckGraphToRaise(
    `create table public.t(id text primary key);`,
    /public\.t has no graph role/,
  );
});

test("the build projection tables are gone", async () => {
  const { rows } = await database.query(
    `select to_regclass('public.build_page_payload') as build_page_payload,
            to_regclass('public.agency_zip_index') as agency_zip_index,
            to_regclass('public.location_path_closure') as location_path_closure`,
  );
  expect(rows).toEqual([
    {
      build_page_payload: null,
      agency_zip_index: null,
      location_path_closure: null,
    },
  ]);
});

test("a table named like a dropped build projection table has no exemption", async () => {
  await expectCheckGraphToRaise(
    `create table public.build_page_payload(id text primary key);`,
    /public\.build_page_payload has no graph role/,
  );
});

test("an invalid role raises naming the table", async () => {
  await expectCheckGraphToRaise(
    `create table public.t(id text primary key);
     insert into meta.catalog(schema_name, table_name, properties)
       values ('public', 't', '{"graph": "bogus"}');`,
    /public\.t has invalid graph role bogus/,
  );
});

test("a catalog row with no graph key raises naming the table", async () => {
  await expectCheckGraphToRaise(
    `create table public.t(id text primary key);
     insert into meta.catalog(schema_name, table_name, properties)
       values ('public', 't', '{}');`,
    /public\.t has invalid graph role null/,
  );
});

test("a role naming a missing table raises naming it", async () => {
  await expectCheckGraphToRaise(
    `insert into meta.catalog(schema_name, table_name, properties)
       values ('public', 'missing', '{"graph": "record"}');`,
    /public\.missing names a missing table/,
  );
});

test("a record table whose only key is to location_path has no distance", async () => {
  await expectCheckGraphToRaise(
    `create table public.t(
       id text primary key,
       location_path_id text references public.location_path(location_path_id)
     );
     insert into meta.catalog(schema_name, table_name, properties)
       values ('public', 't', '{"graph": "record"}');`,
    /public\.t has no distance/,
  );
});

test("a record table with a two-column primary key raises naming it", async () => {
  await expectCheckGraphToRaise(
    `create table public.t(
       agency_id text references public.agency(id),
       n integer,
       primary key (agency_id, n)
     );
     insert into meta.catalog(schema_name, table_name, properties)
       values ('public', 't', '{"graph": "record"}');`,
    /public\.t has no one-column primary key/,
  );
});
