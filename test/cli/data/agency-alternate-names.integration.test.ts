import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createCommandDirectory } from "../../../src/cli/command-directory.js";
import { defaultDatabaseClientFactory } from "../../../src/cli/database/index.js";
import { runIntake } from "../../../src/cli/index.js";
import { createCallCache } from "../../../src/cli/state/call-cache/index.js";
import { createSourceNameToCanonicalIdLedger } from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import { completeTransform } from "../../../src/cli/state/transform-completion.js";
import { createTransformDataContext } from "../../../src/cli/transform/personnel-resolver.js";
import { buildArtifactsEnvelope } from "../../../src/cli/transform/source-transform.js";
import { Artifacts } from "../../../src/shared/io/Artifacts.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../database/intake-postgres.js";

const source = "org/policeconduct/manual";

describe("agency alternate names through the data CLI", () => {
  let db: IntakeDatabase;
  let workspace: string;

  beforeAll(async () => {
    db = await startIntakeDatabase();
    workspace = await mkdtemp(path.join(tmpdir(), "alternate-names-"));
    vi.stubEnv("INTAKE_WORKSPACE", workspace);
    vi.stubEnv("DATABASE_URL", db.connectionString);
  }, 180_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.stop();
    if (workspace) await rm(workspace, { recursive: true, force: true });
  });

  async function command(...args: string[]) {
    const result = await runIntake(["data", ...args]);
    expect(result, result.stderr).toMatchObject({ exitCode: 0 });
  }
  async function acquire(kind: string, record: Record<string, unknown>) {
    vi.stubEnv("MANUAL_KIND", kind);
    vi.stubEnv("MANUAL_RECORD", JSON.stringify(record));
    await command("acquire", source);
  }
  async function importManual() {
    await command("transform", source);
    await command("generate", source);
    await command("up");
  }
  async function importAgencies(names: Record<string, string>) {
    const locationId = (
      await db.query(
        "select location_path_id from public.location_path where level = 'place'",
      )
    ).rows[0]!.location_path_id;
    const transform = await createCommandDirectory(process.env, {
      namespace: source,
      args: ["data", "transform", source],
    });
    const written = await Artifacts.write(
      transform.outputDirectory,
      buildArtifactsEnvelope(source, transform.commandName, {
        accounting: [],
        artifacts: [
          {
            kind: "Agencies",
            records: Object.fromEntries(
              Object.entries(names).map(([id, name]) => [
                id,
                {
                  spec: {
                    id,
                    name,
                    state: "TX",
                    city: "Test City",
                    address: "1 Main St",
                    zip_code: "75001",
                    location_path_id: locationId,
                    latitude: 32.8,
                    longitude: -96.8,
                  },
                },
              ]),
            ),
          },
        ],
      }),
    );
    await completeTransform(
      path.join(workspace, "state", source),
      written.path,
      null,
    );
    await command("generate", source);
    await command("up");
  }
  async function alternateNames() {
    return (
      await db.query(
        `select agency.name as agency, alternate.name,
                alternate.data_source_values -> 'name' ->> 'source_record_id' as record
           from public.agency_alternate_name as alternate
           join public.agency on agency.id = alternate.agency_id
          order by alternate.name`,
      )
    ).rows;
  }
  async function resolveAgency(agencyName: string) {
    const client = defaultDatabaseClientFactory(db.connectionString);
    await client.connect();
    try {
      const data = createTransformDataContext({
        client,
        ledger: createSourceNameToCanonicalIdLedger({ rootDir: workspace }),
        namespace: source,
        readNames: async () => [],
        logger: { info() {} },
        cache: createCallCache({ rootDir: workspace, namespace: source }),
        commandId: "transform-1",
        intakeVersion: () => "test",
        now: () => new Date(),
      });
      return await data.resolveAgency!({ agencyName, state: "TX" });
    } finally {
      await client.end();
    }
  }

  test("records a source's spelling, keeps it, and matches it", async () => {
    await acquire("LocationPath", {
      location_path_id: "/root/",
      path: "/root/",
      level: "state",
      state_code: "ZZ",
      display_name: "Root",
      parent_location_path_id: null,
    });
    await acquire("LocationPath", {
      location_path_id: "/aa/",
      path: "/root/aa/",
      level: "place",
      display_name: "Test City",
      parent_location_path_id: "/root/",
    });
    await importManual();

    await importAgencies({
      constable: "HARRIS CO. CONST. PCT. 4",
      police: "BULVERDE  POLICE DEPARTMENT",
      first: "FIRST POLICE DEPARTMENT",
      second: "SECOND POLICE DEPARTMENT",
    });
    // The name that differs only in case and spacing adds nothing.
    const recorded = {
      agency: "Harris County Constable Precinct 4",
      name: "Harris Co. Const. PCT. 4",
      record: "constable",
    };
    expect(await alternateNames()).toEqual([recorded]);

    // The source corrects its spelling: the earlier one stays.
    await importAgencies({ constable: "HARRIS CO. CONSTABLE PCT. 4" });
    expect((await alternateNames()).map((row) => row.name)).toContain(
      recorded.name,
    );

    expect(
      (await db.query("select name from public.agency order by name")).rows,
    ).toEqual([
      { name: "Bulverde Police Department" },
      { name: "First Police Department" },
      { name: "Harris County Constable Precinct 4" },
      { name: "Second Police Department" },
    ]);

    // Renamed agencies keep their earlier names, which then match only as
    // alternate names. A name two agencies have had matches neither.
    const matched = await resolveAgency("Harris County Constable Precinct 4");
    expect(matched).not.toBeNull();
    await importAgencies({
      constable: "HARRIS COUNTY WEST CONSTABLE",
      first: "SHARED CO. POLICE",
      second: "SHARED CO. POLICE",
    });
    await importAgencies({
      first: "FIRST POLICE DEPARTMENT",
      second: "SECOND POLICE DEPARTMENT",
    });
    expect(await resolveAgency("HARRIS CO. CONST. PCT. 4")).toEqual(matched);
    expect(
      (await alternateNames()).filter(
        (row) => row.name === "Shared Co. Police",
      ),
    ).toHaveLength(2);
    expect(await resolveAgency("SHARED CO. POLICE")).toBeNull();
  }, 180_000);
});
