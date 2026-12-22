import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  locationPathGeometryMutations,
  writeGeometryMutationFiles,
} from "../../../src/cli/import/artifacts/config.js";
import type { DatabaseClient } from "../../../src/cli/database/index.js";
import { LocationPathGeometryCreate } from "../../../src/cli/import/artifacts/io/LocationPathGeometryCreate.js";
import { LocationPathGeometryUpdate } from "../../../src/cli/import/artifacts/io/LocationPathGeometryUpdate.js";
import {
  createSourceNameToCanonicalIdLedger,
  persistSourceNameToCanonicalIds,
} from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import { buildArtifactsEnvelope } from "../../../src/cli/transform/source-transform.js";
import { Artifacts } from "../../../src/shared/io/Artifacts.js";

const namespace = "gov/census/www2/gazetteer";
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

const shape = (west: number) => ({
  type: "MultiPolygon",
  coordinates: [
    [
      [
        [west, 32],
        [-95, 32],
        [-95, 33],
        [west, 32],
      ],
    ],
  ],
});

// 40 geometries, so the stage reads more than one group of 16: every third
// has an equal stored row (no mutation), every fifth a changed one (an update),
// the rest none (a create).
const keys = Array.from({ length: 40 }, (_, index) => `/zz/${index}/`);
const canonical = (key: string) => `c${key.replaceAll("/", "")}canonical`;
const stored = new Map(
  keys.flatMap((key, index) =>
    index % 3 === 0
      ? [[canonical(key), shape(-96 - index)] as const]
      : index % 5 === 0
        ? [[canonical(key), shape(-90)] as const]
        : [],
  ),
);

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "geometry-stage-"));
  roots.push(root);
  await persistSourceNameToCanonicalIds(
    namespace,
    {
      locationPaths: Object.fromEntries(
        keys.map((key) => [key, { canonicalId: canonical(key) }]),
      ),
      agencies: {},
      personnel: {},
      agencyPersonnel: {},
    },
    { rootDir: root },
  );
  const { path: artifactsPath } = await Artifacts.write(
    path.join(root, "command", "run", namespace, "output"),
    buildArtifactsEnvelope(namespace, "run", {
      accounting: [],
      artifacts: [
        {
          kind: "LocationPathGeometries",
          records: Object.fromEntries(
            keys.map((key, index) => [
              key,
              {
                spec: {
                  location_path_id: key,
                  sourceLocationPathKey: key,
                  selectedYear: 2026,
                  geometry: shape(-96 - index),
                },
              },
            ]),
          ),
        },
      ],
    }),
  );
  const artifacts = await Artifacts.read(artifactsPath);
  return {
    artifacts,
    artifactsPath,
    commandName: "generate",
    workspaceRoot: root,
    ledger: createSourceNameToCanonicalIdLedger({ rootDir: root }),
    commandInput: {},
  };
}

function fakeClient(queries: unknown[][], fail?: Error): DatabaseClient {
  return {
    query: async (sql: string, params: unknown[]) => {
      if (fail !== undefined) throw fail;
      expect(sql).toContain("from public.location_path_geometry");
      queries.push(params);
      const ids = (
        Array.isArray(params[0]) ? params[0] : [params[0]]
      ) as string[];
      return {
        rows: ids.flatMap((id) =>
          stored.has(id)
            ? [{ location_path_id: id, boundary: stored.get(id) }]
            : [],
        ),
      };
    },
  } as unknown as DatabaseClient;
}

// The list the stage emitted before it read the stored rows in groups: one
// mutation per record whose geometry differs from its stored row, in record order.
function expectedMutations() {
  return keys.flatMap((key, index) => {
    const id = canonical(key);
    const geometry = shape(-96 - index);
    const existing = stored.get(id);
    if (existing !== undefined && index % 3 === 0) return [];
    const mutation =
      existing === undefined
        ? LocationPathGeometryCreate.new({
            metadata: { name: id, namespace },
            spec: {
              location_path_id: id,
              sourceLocationPathKey: key,
              selectedYear: 2026,
              geometry,
            },
          })
        : LocationPathGeometryUpdate.new({
            metadata: { name: id, namespace },
            spec: {
              operations: [
                {
                  action: "set",
                  path: "geometry",
                  from: JSON.stringify(existing),
                  to: geometry,
                  reason: "Set LocationPathGeometry geometry.",
                  source: {
                    namespace,
                    command: { name: "generate" },
                    kind: "LocationPathGeometry",
                    name: key,
                  },
                },
              ],
            },
          });
    return [
      {
        kind: mutation.kind,
        name: mutation.metadata.name,
        spec: mutation.spec,
      },
    ];
  });
}

it("emits the same ordered mutations, reading stored rows once per group of 16", async () => {
  const queries: unknown[][] = [];
  const mutations = await locationPathGeometryMutations(
    await fixture(),
    fakeClient(queries),
  );
  expect(mutations).toEqual(expectedMutations());
  expect(
    mutations.map((mutation) => "kind" in mutation && mutation.kind),
  ).toContain("LocationPathGeometryUpdate");
  expect(queries).toEqual([
    [keys.slice(0, 16).map(canonical)],
    [keys.slice(16, 32).map(canonical)],
    [keys.slice(32).map(canonical)],
  ]);
});

it("fails when a stored-row read fails", async () => {
  await expect(
    locationPathGeometryMutations(
      await fixture(),
      fakeClient([], new Error("connection lost")),
    ),
  ).rejects.toThrow("connection lost");
});

// The applied import wrote each mutation with `X.write(dir, X.new(...))` and
// referred to it as `{ path, kind }`, with no sha256. The files and refs it
// writes now must match that, byte for byte.
it("writes the applied import's geometry files and refs as the old writer did", async () => {
  const context = await fixture();
  const mutations = await locationPathGeometryMutations(
    context,
    fakeClient([]),
  );
  const commandDirectory = path.join(context.workspaceRoot, "applied");
  const refs = await writeGeometryMutationFiles(
    {
      ...context,
      commandInput: { artifactsPath: context.artifactsPath, commandDirectory },
    },
    mutations,
  );

  const oldDirectory = path.join(context.workspaceRoot, "old");
  const oldRecords = path.join(
    oldDirectory,
    "generate.DatabaseMutations.records",
  );
  const oldRefs = [];
  for (const mutation of expectedMutations()) {
    const written =
      mutation.kind === "LocationPathGeometryCreate"
        ? await LocationPathGeometryCreate.write(
            oldRecords,
            LocationPathGeometryCreate.new({
              metadata: { name: mutation.name, namespace },
              spec: mutation.spec as Parameters<
                typeof LocationPathGeometryCreate.new
              >[0]["spec"],
            }),
          )
        : await LocationPathGeometryUpdate.write(
            oldRecords,
            LocationPathGeometryUpdate.new({
              metadata: { name: mutation.name, namespace },
              spec: mutation.spec as Parameters<
                typeof LocationPathGeometryUpdate.new
              >[0]["spec"],
            }),
          );
    oldRefs.push({
      ref: {
        path: path.relative(oldDirectory, written.path),
        kind: mutation.kind,
      },
    });
  }

  expect(JSON.stringify(refs)).toBe(JSON.stringify(oldRefs));
  for (const { ref } of oldRefs) {
    expect(await readFile(path.join(commandDirectory, ref.path))).toEqual(
      await readFile(path.join(oldDirectory, ref.path)),
    );
  }
  expect(oldRefs.map(({ ref }) => ref.kind)).toContain(
    "LocationPathGeometryUpdate",
  );
});
