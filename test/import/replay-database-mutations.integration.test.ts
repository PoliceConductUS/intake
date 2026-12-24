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
import { DatabaseMutations } from "../../src/cli/import/artifacts/io/DatabaseMutations.js";
import { LocationPathCreate } from "../../src/cli/import/artifacts/io/LocationPathCreate.js";
import { LocationPathGeometryCreate } from "../../src/cli/import/artifacts/io/LocationPathGeometryCreate.js";
import { replayDatabaseMutations } from "../../src/cli/replay/database-mutations/config.js";
import { defaultDatabaseClientFactory } from "../../src/cli/database/index.js";
import { importArtifacts } from "./completed-artifacts.js";
import { Artifacts } from "../../src/shared/io/Artifacts.js";
import { persistSourceNameToCanonicalIds } from "../../src/cli/state/source-name-to-canonical-id/index.js";
import { yamlResourceFileName } from "../../src/shared/io/resource.js";
import {
  startIntakeDatabase,
  type IntakeDatabase,
} from "../cli/database/intake-postgres.js";

const LOCATION_PATH_ID = "mn/saint-paul/msp";

function agencySpec(id: string, slug: string): Record<string, unknown> {
  return {
    id,
    name: `Agency ${id}`,
    city: "Saint Paul",
    state: "MN",
    address: "444 Cedar Street",
    zip_code: "55101",
    contact_name: null,
    contact_email: null,
    slug,
    location_path_id: LOCATION_PATH_ID,
    latitude: 44.955097,
    longitude: -93.102211,
  };
}

async function writeEnvelope(
  rootDir: string,
  mutations: { kind: string; name: string; spec: Record<string, unknown> }[],
): Promise<string> {
  const written = await DatabaseMutations.write(
    rootDir,
    DatabaseMutations.new({
      metadata: {
        name: "run-1",
        namespace: "com/site/my/mnitservices/post-license-search",
      },
      spec: { mutations },
    }),
  );
  return written.path;
}

async function writeRefEnvelope(
  rootDir: string,
  mutationPath: string,
  kind: string,
): Promise<string> {
  const written = await DatabaseMutations.write(
    rootDir,
    DatabaseMutations.new({
      metadata: {
        name: "run-1",
        namespace: "com/site/my/mnitservices/post-license-search",
      },
      spec: {
        mutations: [
          { ref: { path: path.relative(rootDir, mutationPath), kind } },
        ],
      },
    }),
  );
  return written.path;
}

describe("replay against a real Postgres", () => {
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
       values ($1, '/mn/saint-paul/', 'place', 'Minnesota','saint-paul',null)`,
      [LOCATION_PATH_ID],
    );
  });

  test("batches contiguous creates into the same table and applies every row", async () => {
    const rootDir = await mkdtemp(path.join(tmpdir(), "intake-replay-"));
    const envelopePath = await writeEnvelope(
      rootDir,
      [1, 2, 3].map((n) => ({
        kind: "AgencyCreate",
        name: `agency-${n}`,
        spec: agencySpec(`agency-${n}`, `agency-${n}`),
      })),
    );

    const result = await replayDatabaseMutations({
      databaseMutationsPath: envelopePath,
      env: { DATABASE_URL: db.connectionString },
    });

    expect(result.ok).toBe(true);
    const rows = await db.query(
      "select id, slug from public.agency order by id",
    );
    expect(rows.rows).toEqual([
      { id: "agency-1", slug: "agency-1" },
      { id: "agency-2", slug: "agency-2" },
      { id: "agency-3", slug: "agency-3" },
    ]);
  });

  test("persists nullable agency status and date through create and update mutations", async () => {
    const rootDir = await mkdtemp(path.join(tmpdir(), "intake-status-"));
    const envelopePath = await writeEnvelope(rootDir, [
      {
        kind: "AgencyCreate",
        name: "agency-1",
        spec: {
          ...agencySpec("agency-1", "agency-1"),
          status: "ACTIVE",
          status_date: "2005-03-14",
        },
      },
      {
        kind: "AgencyCreate",
        name: "agency-2",
        spec: {
          ...agencySpec("agency-2", "agency-2"),
          status: "INACTIVE",
          status_date: null,
        },
      },
      {
        kind: "AgencyCreate",
        name: "agency-3",
        spec: agencySpec("agency-3", "agency-3"),
      },
    ]);
    expect(
      await replayDatabaseMutations({
        databaseMutationsPath: envelopePath,
        env: { DATABASE_URL: db.connectionString },
      }),
    ).toMatchObject({ ok: true });
    expect(
      (
        await db.query(
          "select id, status, status_date::text from public.agency order by id",
        )
      ).rows,
    ).toEqual([
      { id: "agency-1", status: "ACTIVE", status_date: "2005-03-14" },
      { id: "agency-2", status: "INACTIVE", status_date: null },
      { id: "agency-3", status: null, status_date: null },
    ]);

    const source = {
      namespace: "com/site/my/mnitservices/post-license-search",
      command: { name: "import" },
      kind: "Agency",
      name: "agency-1",
    };
    const updatePath = await writeEnvelope(rootDir, [
      {
        kind: "AgencyUpdate",
        name: "agency-1",
        spec: {
          operations: [
            {
              action: "set",
              path: "status",
              from: "ACTIVE",
              to: "INACTIVE",
              reason: "Source status changed.",
              source,
            },
            {
              action: "set",
              path: "status_date",
              from: "2005-03-14",
              to: null,
              reason: "Source status date is unknown.",
              source,
            },
          ],
        },
      },
    ]);
    expect(
      await replayDatabaseMutations({
        databaseMutationsPath: updatePath,
        env: { DATABASE_URL: db.connectionString },
      }),
    ).toMatchObject({ ok: true });
    expect(
      (
        await db.query(
          "select status, status_date from public.agency where id = 'agency-1'",
        )
      ).rows,
    ).toEqual([{ status: "INACTIVE", status_date: null }]);
  });

  test("fails loud when a create targets an already-existing row", async () => {
    await db.query(
      `insert into public.agency (id, name, city, state, address, zip_code, slug, location_path_id, latitude, longitude)
       values ('agency-1', 'A', 'Saint Paul', 'MN', '444 Cedar', '55101', 'existing', $1, 44.9, -93.1)`,
      [LOCATION_PATH_ID],
    );
    const rootDir = await mkdtemp(path.join(tmpdir(), "intake-replay-"));
    const envelopePath = await writeEnvelope(rootDir, [
      {
        kind: "AgencyCreate",
        name: "agency-1",
        spec: agencySpec("agency-1", "a1"),
      },
    ]);

    const result = await replayDatabaseMutations({
      databaseMutationsPath: envelopePath,
      env: { DATABASE_URL: db.connectionString },
    });

    expect(result).toEqual({
      ok: false,
      error: new Error(
        'DatabaseMutation cannot create Agency: duplicate key value violates unique constraint "agency_pkey": Key (id)=(agency-1) already exists.',
      ),
    });
    // The transaction rolled back: the pre-existing row is untouched, no partial writes.
    const rows = await db.query("select slug from public.agency");
    expect(rows.rows).toEqual([{ slug: "existing" }]);
  });

  test("applies an update by canonical id (metadata.name is the row key, ADR 0027)", async () => {
    // An existing id-keyed row; its canonical id is what the update must locate.
    await db.query(
      `insert into public.agency (id, name, city, state, address, zip_code, slug, location_path_id, latitude, longitude)
       values ('agency-canonical-id', 'A', 'Saint Paul', 'MN', '444 Cedar', '55101', 'old-slug', $1, 44.9, -93.1)`,
      [LOCATION_PATH_ID],
    );
    const rootDir = await mkdtemp(path.join(tmpdir(), "intake-replay-"));
    const source = {
      namespace: "com/site/my/mnitservices/post-license-search",
      command: { name: "import" },
      kind: "Agency",
      name: "agency-canonical-id",
    };
    // metadata.name is the canonical id (the row key), NOT the source name — the
    // update spec carries no id, so replay locates the row by metadata.name.
    const envelopePath = await writeEnvelope(rootDir, [
      {
        kind: "AgencyUpdate",
        name: "agency-canonical-id",
        spec: {
          operations: [
            {
              action: "set",
              path: "name",
              from: "A",
              to: "Corrected Agency",
              reason: "Set Agency name.",
              source,
            },
          ],
        },
      },
    ]);

    const result = await replayDatabaseMutations({
      databaseMutationsPath: envelopePath,
      env: { DATABASE_URL: db.connectionString },
    });

    expect(result.ok).toBe(true);
    const rows = await db.query(
      "select id, name, slug from public.agency where id = 'agency-canonical-id'",
    );
    expect(rows.rows).toEqual([
      { id: "agency-canonical-id", name: "Corrected Agency", slug: "old-slug" },
    ]);
  });

  test("stores a location path centroid and bbox as real PostGIS geometry", async () => {
    await db.query(
      `insert into public.location_path (location_path_id, path, level, display_name,segment,state_code)
       values ('ramsey-county', '/mn/ramsey-county/', 'administrative_area', 'Minnesota','ramsey-county',null)`,
    );
    const rootDir = await mkdtemp(path.join(tmpdir(), "intake-replay-"));
    const mutation = await LocationPathCreate.write(
      path.join(rootDir, "mutations"),
      LocationPathCreate.new({
        metadata: {
          name: "lp",
          namespace: "com/site/my/mnitservices/post-license-search",
        },
        spec: {
          location_path_id: "lp",
          path: "/mn/ramsey-county/saint-paul/",
          segment: "saint-paul",
          level: "place",
          resolution_class: "primary",
          display_name: "Saint Paul",
          parent_location_path_id: "ramsey-county",
          centroid: { type: "Point", coordinates: [-93.09, 44.9537] },
          bbox: {
            type: "Polygon",
            coordinates: [
              [
                [-93.23, 44.88],
                [-92.98, 44.88],
                [-92.98, 45.03],
                [-93.23, 45.03],
                [-93.23, 44.88],
              ],
            ],
          },
        },
      }),
    );
    const envelopePath = await writeRefEnvelope(
      rootDir,
      mutation.path,
      "LocationPathCreate",
    );

    const result = await replayDatabaseMutations({
      databaseMutationsPath: envelopePath,
      env: { DATABASE_URL: db.connectionString },
    });

    expect(result.ok).toBe(true);
    const rows = await db.query(
      `select round(ST_X(centroid::geometry)::numeric, 4) as cx,
              round(ST_Y(centroid::geometry)::numeric, 4) as cy,
              ST_GeometryType(bbox) as bbox_type,
              round(ST_Area(bbox)::numeric, 4) as bbox_area
       from public.location_path where location_path_id = 'lp'`,
    );
    expect(rows.rows).toEqual([
      {
        cx: -93.09,
        cy: 44.9537,
        bbox_type: "ST_Polygon",
        bbox_area: 0.0375,
      },
    ]);
  });

  test("stores location path geometry boundary as a real PostGIS value", async () => {
    await db.query(
      `insert into public.location_path (location_path_id, path, level, display_name,segment,state_code)
       values ('lp', '/mn/', 'state', 'Minnesota','mn','MN')`,
    );
    const rootDir = await mkdtemp(path.join(tmpdir(), "intake-replay-"));
    const mutation = await LocationPathGeometryCreate.write(
      path.join(rootDir, "mutations"),
      LocationPathGeometryCreate.new({
        metadata: {
          name: "lp",
          namespace: "com/site/my/mnitservices/post-license-search",
        },
        spec: {
          location_path_id: "lp",
          sourceLocationPathKey: "place:GEOID:2743000",
          geometry: JSON.stringify({
            type: "MultiPolygon",
            coordinates: [
              [
                [
                  [-93.2, 44.9],
                  [-93.0, 44.9],
                  [-93.0, 45.0],
                  [-93.2, 45.0],
                  [-93.2, 44.9],
                ],
              ],
            ],
          }),
        },
      }),
    );
    const envelopePath = await writeRefEnvelope(
      rootDir,
      mutation.path,
      "LocationPathGeometryCreate",
    );

    const result = await replayDatabaseMutations({
      databaseMutationsPath: envelopePath,
      env: { DATABASE_URL: db.connectionString },
    });

    expect(result.ok).toBe(true);
    const rows = await db.query(
      `select ST_GeometryType(boundary) as t, ST_SRID(boundary) as srid,
              round(ST_Area(boundary)::numeric, 4) as area
       from public.location_path_geometry where location_path_id = 'lp'`,
    );
    expect(rows.rows).toEqual([
      { t: "ST_MultiPolygon", srid: 4326, area: 0.02 },
    ]);
  });

  // The artifacts of one agency, its officer and agency_personnel row, with
  // the place path and geometry they resolve into.
  async function pipelineFixture(runId: string) {
    const rootDir = await mkdtemp(path.join(tmpdir(), "intake-pipeline-"));

    // Seed the place path (+ geometry) the agency resolves into by containment,
    // and the path the streamed geometry attaches to.
    await db.query(
      `insert into public.location_path (location_path_id, path, level, display_name,segment,state_code) values
       ('saint-paul-location-path-id', '/mn/ramsey-county/saint-paul/', 'place', 'Minnesota','saint-paul',null),
       ('mn/saint-paul/minnesota-state-patrol', '/mn/state-patrol-geometry/', 'place', 'Minnesota','state-patrol-geometry',null)`,
    );
    await db.query(
      "insert into public.location_path_geometry (location_path_id, boundary) values ('saint-paul-location-path-id', ST_GeomFromGeoJSON($1))",
      [
        JSON.stringify({
          type: "Polygon",
          coordinates: [
            [
              [-93.2, 44.9],
              [-93.0, 44.9],
              [-93.0, 45.0],
              [-93.2, 45.0],
              [-93.2, 44.9],
            ],
          ],
        }),
      ],
    );

    const writtenArtifacts = await Artifacts.write(
      path.join(rootDir, "output"),
      Artifacts.new({
        metadata: {
          name: "test-run",
          namespace: "com/site/my/mnitservices/post-license-search",
        },
        spec: {
          artifacts: [
            {
              kind: "LocationPathGeometries",
              spec: {
                records: {
                  "saint-paul-geometry": {
                    spec: {
                      location_path_id: "/mn/ramsey-county/saint-paul/",
                      sourceLocationPathKey: "place:GEOID:2743000",
                      geometry: JSON.stringify({
                        type: "Polygon",
                        coordinates: [
                          [
                            [-93.2, 44.9],
                            [-93.0, 44.9],
                            [-93.0, 45.0],
                            [-93.2, 45.0],
                            [-93.2, 44.9],
                          ],
                        ],
                      }),
                    },
                  },
                },
              },
            },
            {
              kind: "Agencies",
              spec: {
                records: {
                  "agency-source-id": {
                    spec: {
                      name: "Minnesota State Patrol",
                      city: "Saint Paul",
                      state: "MN",
                      address: "444 Cedar Street",
                      zip_code: "55101",
                      contact_name: null,
                      contact_email: null,
                      slug: "minnesota-state-patrol",
                      location_path_id: "saint-paul-location-path-id",
                      latitude: 44.955097,
                      longitude: -93.102211,
                    },
                  },
                },
              },
            },
            {
              kind: "Personnel",
              spec: {
                records: {
                  "personnel-source-id": {
                    spec: {
                      first_name: "Spenser",
                      last_name: "Stockwell",
                      middle_name: null,
                      prefix: null,
                      suffix: null,
                      slug: "spenser-stockwell",
                    },
                  },
                },
              },
            },
            {
              kind: "AgencyPersonnel",
              spec: {
                records: {
                  "agency-personnel-source-id": {
                    spec: {
                      agency_id: "agency-source-id",
                      personnel_id: "personnel-source-id",
                      badge_number: "49112",
                      start_date: "2020-01-01",
                      labels: [],
                      end_date: null,
                      title: "Peace Officer",
                    },
                  },
                },
              },
            },
          ],
        },
      }),
    );
    await persistSourceNameToCanonicalIds(
      "com/site/my/mnitservices/post-license-search",
      {
        locationPaths: {
          "place:GEOID:2743000": {
            kind: "LocationPath",
            canonicalId: "mn/saint-paul/minnesota-state-patrol",
          },
        },
        agencies: {
          "agency-source-id": {
            kind: "Agency",
            canonicalId: "agency-canonical-id",
          },
        },
        personnel: {
          "personnel-source-id": {
            kind: "Personnel",
            canonicalId: "personnel-canonical-id",
          },
        },
        agencyPersonnel: {
          "agency-personnel-source-id": {
            kind: "AgencyPersonnel",
            canonicalId: "agency-personnel-canonical-id",
          },
        },
      },
      { rootDir },
    );

    const commandDirectory = path.join(
      rootDir,
      "intake",
      "commands",
      `2026-06-08T00-00-00-000Z-${runId}`,
    );
    return { rootDir, writtenArtifacts, commandDirectory };
  }

  test("imports artifacts end to end and applies the rows to the database", async () => {
    const runId = "tz4a98xxat96iws9zmbrgj3a";
    const { rootDir, writtenArtifacts, commandDirectory } =
      await pipelineFixture(runId);
    const result = await importArtifacts({
      artifactsPath: writtenArtifacts.path,
      env: {
        DATABASE_URL: db.connectionString,
        INTAKE_WORKSPACE: rootDir,
      },
      logger: { info: () => {}, debug: () => {} },
      commandName: runId,
      commandDirectory,
    });

    expect(result).toMatchObject({
      ok: true,
      databaseMutationsPath: expect.any(String),
      counts: {
        mutations: 4,
        recordsByEntityType: {
          Agency: 1,
          AgencyPersonnel: 1,
          LocationPathGeometry: 1,
          Personnel: 1,
        },
      },
    });

    // The rows landed in the real database with their resolved canonical ids.
    expect((await db.query("select id, slug from public.agency")).rows).toEqual(
      [{ id: "agency-canonical-id", slug: "minnesota-state-patrol" }],
    );
    expect(
      (await db.query("select id, first_name from public.personnel")).rows,
    ).toEqual([{ id: "personnel-canonical-id", first_name: "Spenser" }]);
    expect(
      (
        await db.query(
          "select agency_id, personnel_id from public.agency_personnel",
        )
      ).rows,
    ).toEqual([
      {
        agency_id: "agency-canonical-id",
        personnel_id: "personnel-canonical-id",
      },
    ]);
    expect(
      (
        await db.query(
          "select location_path_id from public.location_path_geometry where location_path_id = 'mn/saint-paul/minnesota-state-patrol'",
        )
      ).rows,
    ).toEqual([{ location_path_id: "mn/saint-paul/minnesota-state-patrol" }]);
    // An applied import keeps its envelope's geometry mutation as a ref to its
    // own file in the command folder, as before faster-data-import.
    const applied = await DatabaseMutations.read(
      result.ok ? result.databaseMutationsPath! : "",
      { raw: true },
    );
    expect(
      applied.spec.mutations.filter(
        (item) =>
          "ref" in item && item.ref.kind === "LocationPathGeometryCreate",
      ),
    ).toEqual([
      {
        ref: {
          path: expect.stringMatching(
            new RegExp(
              `^${runId}\\.DatabaseMutations\\.records/.+\\.LocationPathGeometryCreate\\.yaml$`,
            ),
          ),
          kind: "LocationPathGeometryCreate",
        },
      },
    ]);
  });
  // artifacts-database-import spec: "Database record CRU failure stops the
  // import" and "Database record CRU fails".
  test("stops at the first database write that fails, rolls back, and reports the database error, never success", async () => {
    const runId = "u05b09yybu07jxt0ancshk4b";
    const { rootDir, writtenArtifacts, commandDirectory } =
      await pipelineFixture(runId);
    const asked: string[] = [];
    const result = await importArtifacts({
      artifactsPath: writtenArtifacts.path,
      env: {
        DATABASE_URL: db.connectionString,
        INTAKE_WORKSPACE: rootDir,
      },
      logger: { info: () => {}, debug: () => {} },
      commandName: runId,
      commandDirectory,
      clientFactory: (url) => {
        const real = defaultDatabaseClientFactory(url);
        return {
          connect: () => real.connect(),
          end: () => real.end(),
          query: async (text, values) => {
            asked.push(text);
            if (/insert\s+into\s+public\.personnel\b/i.test(text))
              throw new Error("permission denied for table personnel");
            return real.query(text, values);
          },
        };
      },
    });

    expect(result).toMatchObject({
      ok: false,
      error: expect.objectContaining({
        message: expect.stringContaining(
          "permission denied for table personnel",
        ),
      }),
    });
    // Nothing after the failed write, and no commit.
    const failed = asked.findIndex((text) =>
      /insert\s+into\s+public\.personnel\b/i.test(text),
    );
    expect(
      asked
        .slice(failed + 1)
        .filter((text) => /^\s*(insert|update)\b/i.test(text)),
    ).toEqual([]);
    expect(asked.some((text) => /^\s*rollback\b/i.test(text))).toBe(true);
    expect(asked.some((text) => /^\s*commit\b/i.test(text))).toBe(false);
    // The transaction rolled back: the agency written before it is gone.
    expect((await db.query("select id from public.agency")).rows).toEqual([]);
  });
});
