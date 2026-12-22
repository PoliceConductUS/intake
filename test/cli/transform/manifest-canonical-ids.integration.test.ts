import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { transformSource } from "../../../src/cli/transform/index.js";
import {
  buildArtifactsEnvelope,
  type SourceManifest,
  type SourceTransform,
} from "../../../src/cli/transform/source-transform.js";
import { Artifacts } from "../../../src/shared/io/index.js";
import { loadExcludedRecords } from "../../../src/shared/io/excluded-records.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../database/intake-postgres.js";

// Canonical IDs no source may see (config-driven-source-import, "The manifest
// carries no canonical ids").
const CANONICAL = ["agency-canon-1", "person-canon-1", "ap-canon-1"];

let database: IntakeDatabase;

beforeAll(async () => {
  database = await startIntakeDatabase();
  await database.query(`
    insert into public.location_path(location_path_id,path,level,display_name,parent_location_path_id,segment,state_code)
    values
      ('lp-tx','/tx/','state','Texas',null,'tx','TX'),
      ('lp-tx-area','/tx/test-county/','administrative_area','Test County','lp-tx','test-county',null),
      ('lp-tx-place','/tx/test-county/test-city/','place','Test City','lp-tx-area','test-city',null);
    insert into public.state_filing_period(location_path_id,years,citation)
    values ('lp-tx',2,'Tex. Civ. Prac. & Rem. Code § 16.003');
    insert into public.agency(id,name,city,state,address,zip_code,latitude,longitude,slug,location_path_id,parent_federal_agency_id)
    values ('agency-canon-1','Test Police Department','Test City','TX','1 St','00001',1,1,'test-pd','lp-tx-place',null);
    insert into public.personnel(id,first_name,last_name,slug)
    values ('person-canon-1','John','Smith','john-smith');
    insert into public.agency_personnel(id,agency_id,personnel_id,title,start_date,end_date,reported_employment,data_source_values,labels)
    values ('ap-canon-1','agency-canon-1','person-canon-1','Officer','2010-01-01',null,null,'{}','[]');
  `);
}, 180_000);

afterAll(async () => {
  await database?.stop();
});

test("the manifest a source returns carries no canonical ids, after resolveAgency, resolvePersonnel and personOfPersonnel", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "manifest-canonical-"));
  try {
    const seen: unknown[] = [];
    const source: SourceTransform = async ({ data }) => {
      const agency = await data!.resolveAgency!({
        agencyName: "Test Police Department",
        state: "TX",
      });
      const [results] = await data!.resolvePersonnel([
        {
          record: "r1",
          agencyIds: [agency!.agencyId],
          text: "John Smith",
          recordDate: null,
        },
      ]);
      const link = results!.find((result) => "agencyPersonnelId" in result) as
        { agencyPersonnelId: string } | undefined;
      const person = await data!.personOfPersonnel!(link!.agencyPersonnelId);
      seen.push(agency, results, person);
      const manifest: SourceManifest = {
        accounting: [],
        artifacts: [
          {
            kind: "ReviewPersonnel",
            records: {
              [`r1|${link!.agencyPersonnelId}`]: {
                spec: {
                  review_id: "r1",
                  agency_personnel_id: link!.agencyPersonnelId,
                },
              },
            },
          },
        ],
      };
      return manifest;
    };
    const result = await transformSource(
      "test/canonical",
      ["input.json"],
      {},
      {
        sourcesRoot: root,
        state: root,
        env: {
          DATABASE_URL: database.connectionString,
          INTAKE_WORKSPACE: root,
        },
        produces: ["ReviewPersonnel"],
        beginCompletion: async () => {},
        complete: async () => {},
        loadSourceModule: async () => source,
        readXlsx: async () => [],
        digest: async () => "digest",
        makeWorkspace: async () => ({
          outputDirectory: root,
          commandId: "command",
          logger: { info: () => {}, error: () => {} },
          close: () => {},
        }),
        createEmitSink: () => ({
          emit: async () => {},
          records: async function* () {},
          flush: async () => [],
        }),
        loadExcludedRecords,
        writeEnvelope: async (directory, sourceId, digest, filtered) =>
          Artifacts.write(
            directory,
            buildArtifactsEnvelope(sourceId, digest, filtered),
          ),
      },
    );
    if (!("artifactsPath" in result)) throw new Error(JSON.stringify(result));
    // The envelope and every file it refers to.
    const directory = path.dirname(result.artifactsPath);
    const written = (
      await Promise.all(
        (await readdir(directory))
          .filter((name) => name.endsWith(".yaml"))
          .map((name) => readFile(path.join(directory, name), "utf8")),
      )
    ).join("\n");
    expect(written).toContain("agency_personnel_id");
    for (const id of CANONICAL) {
      expect(written).not.toContain(id);
      expect(JSON.stringify(seen)).not.toContain(id);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);
