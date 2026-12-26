import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import { acquire } from "../../sources/org/policeconduct/manual/acquire.js";
import { transform } from "../../sources/org/policeconduct/manual/transform.js";
import { buildArtifactsEnvelope } from "../../src/cli/transform/source-transform.js";
import { importArtifacts } from "./completed-artifacts.js";
import { Artifacts } from "../../src/shared/io/Artifacts.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../cli/database/intake-postgres.js";
import { unusedServiceClients } from "../shared/services/harness.js";

const NAMESPACE = "org/policeconduct/manual";

const TX_ID = "tx-location-path-id";
const COUNTY_ID = "travis-county-location-path-id";

async function importRecord(
  db: IntakeDatabase,
  record: Record<string, unknown>,
  runId: string,
) {
  const rootDir = await mkdtemp(path.join(tmpdir(), "manual-sfp-"));
  const state = await mkdtemp(path.join(tmpdir(), "manual-state-"));
  await acquire({
    clients: unusedServiceClients(),
    sourceDir: await mkdtemp(path.join(tmpdir(), "manual-src-")),
    state,
    env: {
      MANUAL_KIND: "StateFilingPeriod",
      MANUAL_RECORD: JSON.stringify(record),
    },
    data: {} as never,
  });
  const manifest = await transform({
    paths: [],
    readXlsx: async () => [],
    state,
    emit: async () => {},
  } as never);
  const envelope = buildArtifactsEnvelope(NAMESPACE, "digest", manifest);
  const writtenArtifacts = await Artifacts.write(
    path.join(rootDir, "output"),
    envelope,
  );
  return importArtifacts({
    artifactsPath: writtenArtifacts.path,
    env: { DATABASE_URL: db.connectionString, INTAKE_WORKSPACE: rootDir },
    logger: { info: () => {}, debug: () => {} },
    commandName: runId,
    commandDirectory: path.join(
      rootDir,
      "intake",
      "commands",
      `2026-08-26T00-00-00-000Z-${runId}`,
    ),
  });
}

describe("manual StateFilingPeriod imports against real Postgres", () => {
  let db: IntakeDatabase;

  beforeAll(async () => {
    db = await startIntakeDatabase();
  }, 180_000);

  afterAll(async () => {
    await db?.stop();
  });

  beforeEach(async () => {
    await db.truncateAll();
    await db.query(
      `insert into public.location_path (location_path_id, path, level, display_name,segment,state_code)
       values ($1, '/tx/', 'state', 'Texas','tx','TX')`,
      [TX_ID],
    );
    await db.query(
      `insert into public.location_path (location_path_id, path, level, display_name, parent_location_path_id,segment,state_code)
       values ($1, '/tx/travis-county/', 'administrative_area', 'Travis County', $2,'travis-county',null)`,
      [COUNTY_ID, TX_ID],
    );
  });

  test("lands the period keyed by the state's location_path_id", async () => {
    const result = await importRecord(
      db,
      {
        location_path_id: "/tx/",
        years: 2,
        citation: "Tex. Civ. Prac. & Rem. Code \u00a7 16.003",
      },
      "tz4a98xxat96iws9zmbrgj3c",
    );
    expect(result).toMatchObject({ ok: true });
    expect(
      (
        await db.query(
          "select location_path_id, years, citation from public.state_filing_period",
        )
      ).rows,
    ).toEqual([
      {
        location_path_id: TX_ID,
        years: 2,
        citation: "Tex. Civ. Prac. & Rem. Code \u00a7 16.003",
      },
    ]);
  });

  test("fails naming the record when the path matches no location_path", async () => {
    const result = await importRecord(
      db,
      { location_path_id: "/zz/", years: 2, citation: "Zz. Code" },
      "tz4a98xxat96iws9zmbrgj3d",
    );
    expect(result).toMatchObject({
      ok: false,
      error: expect.objectContaining({
        message: expect.stringContaining('references LocationPath "/zz/"'),
      }),
    });
    expect(
      (
        await db.query(
          "select count(*)::int as n from public.state_filing_period",
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
  });

  test("fails naming the record when the path is not a state", async () => {
    const result = await importRecord(
      db,
      {
        location_path_id: "/tx/travis-county/",
        years: 2,
        citation: "Tex. Civ. Prac. & Rem. Code \u00a7 16.003",
      },
      "tz4a98xxat96iws9zmbrgj3e",
    );
    expect(result).toMatchObject({
      ok: false,
      error: expect.objectContaining({
        message: expect.stringContaining(
          'references LocationPath "/tx/travis-county/", which is not a state',
        ),
      }),
    });
    expect(
      (
        await db.query(
          "select count(*)::int as n from public.state_filing_period",
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
  });
});
