import { afterAll, beforeAll, expect, test } from "vitest";
import { startIntakeDatabase, type IntakeDatabase } from "./intake-postgres.js";

// The stored shape of source-set labels and licensing authority explanations
// (20261213000000_source_set_labels.sql).
let database: IntakeDatabase;
beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
      values ('lp-zz','/zz/','state','Test State',null,'zz','ZZ'),
             ('lp-zz-area','/zz/test-county/','administrative_area','Test County','lp-zz','test-county',null),
             ('lp-zz-place','/zz/test-county/test-city/','place','Test City','lp-zz-area','test-city',null);
    insert into public.licensing_authority(id,name,location_path_id)
      values ('authority','Test Authority','lp-zz');
    insert into public.authority_license(id,licensing_authority_id,name)
      values ('al','authority','Peace Officer');
    insert into public.personnel(id,first_name,slug) values ('p','Person','person');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id)
      values ('agency','Agency','Test City','ZZ','1 Test St','00001',1,1,'agency','lp-zz-place');
    insert into public.license(id,personnel_id,authority_license_id)
      values ('license','p','al');
  `);
}, 120_000);
afterAll(async () => {
  await database?.stop();
});

const labelled = (labels: unknown) =>
  database.query(
    "insert into public.license_action(id,license_id,action,labels) values ($1,'license','Administrative Hold',$2::jsonb)",
    [`action-${Math.random()}`, JSON.stringify(labels)],
  );

test.each([
  [
    "license_action",
    "insert into public.license_action(id,license_id,action) values ('plain','license','Granted')",
  ],
  [
    "agency_personnel",
    "insert into public.agency_personnel(id,agency_id,personnel_id,title) values ('plain','agency','p','Officer')",
  ],
])("%s rejects a row without labels", async (_table, sql) => {
  await expect(database.query(sql)).rejects.toThrow(
    /null value in column "labels"/,
  );
});

test("an empty list of labels is stored", async () => {
  await labelled([]);
  const { rows } = await database.query(
    "select count(*)::int as n from public.license_action where labels = '[]'::jsonb",
  );
  expect(rows[0].n).toBeGreaterThan(0);
});

test("a warning label, with or without an explanation, is stored", async () => {
  await expect(
    labelled([{ text: "Adverse Action", tone: "warning" }]),
  ).resolves.toBeDefined();
  await expect(
    labelled([
      { text: "Started 31 days", tone: "warning", explanation_id: "e" },
    ]),
  ).resolves.toBeDefined();
});

test.each([
  ["blank text", [{ text: " ", tone: "warning" }]],
  ["another tone", [{ text: "x", tone: "info" }]],
  ["a missing tone", [{ text: "x" }]],
  ["an unknown key", [{ text: "x", tone: "warning", color: "yellow" }]],
  ["a non-array", { text: "x", tone: "warning" }],
])("labels with %s are rejected", async (_name, labels) => {
  await expect(labelled(labels)).rejects.toThrow(/license_action_labels_valid/);
});

test("assignments carry the same labels check", async () => {
  await expect(
    database.query(
      "insert into public.agency_personnel(id,agency_id,personnel_id,title,labels) values ('ap', 'agency', 'p', 'Officer', '[{\"text\":\"x\",\"tone\":\"info\"}]')",
    ),
  ).rejects.toThrow(/agency_personnel_labels_valid/);
});

const explanation = (id: string, citations: unknown) =>
  database.query(
    "insert into public.licensing_authority_explanation(id,licensing_authority_id,heading,body,citations,sort_order) values ($1,'authority','Heading','Body',$2::jsonb,1)",
    [id, JSON.stringify(citations)],
  );

test("an explanation with https citations is stored", async () => {
  await expect(
    explanation("ok", [
      { citation: "Tex. Occ. Code § 1701.310", url: "https://example.gov/x" },
    ]),
  ).resolves.toBeDefined();
});

test.each([
  ["no citations", []],
  ["an http url", [{ citation: "x", url: "http://example.gov" }]],
  ["a blank citation", [{ citation: "", url: "https://example.gov" }]],
  ["an unknown key", [{ citation: "x", url: "https://e.gov", page: 1 }]],
])("an explanation with %s is rejected", async (name, citations) => {
  await expect(explanation(`bad-${name}`, citations)).rejects.toThrow(
    /licensing_authority_explanation_citations_valid/,
  );
});
