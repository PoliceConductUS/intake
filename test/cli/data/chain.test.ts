import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  chainDir,
  generateEntry,
  listEntries,
} from "../../../src/cli/data/chain.js";
import {
  DatabaseMutations,
  type DatabaseMutationsEnvelope,
} from "../../../src/cli/import/artifacts/io/DatabaseMutations.js";
import { LocationPathGeometryCreate } from "../../../src/cli/import/artifacts/io/LocationPathGeometryCreate.js";
import { LocationPathGeometryUpdate } from "../../../src/cli/import/artifacts/io/LocationPathGeometryUpdate.js";

type GeometryMutation = {
  kind: "LocationPathGeometryCreate" | "LocationPathGeometryUpdate";
  name: string;
  spec: Record<string, unknown>;
};

const tempDirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});

describe("data-mutation chain default root", () => {
  it("fails on a missing workspace instead of reading an empty chain", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "chain-"));
    tempDirs.push(root);
    const missing = path.join(root, "absent");
    vi.stubEnv("INTAKE_WORKSPACE", missing);
    expect(() => chainDir()).toThrow(
      `INTAKE_WORKSPACE ${missing} is not an existing folder.`,
    );
    await expect(listEntries()).rejects.toThrow("is not an existing folder.");
    await expect(stat(missing)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

function envelope(
  namespace: string,
  mutations: unknown[],
): DatabaseMutationsEnvelope {
  return {
    apiVersion: "policeconduct.org/intake/v1alpha1",
    kind: "DatabaseMutations",
    metadata: {
      name: `${namespace}-src`,
      namespace,
      databaseSchema: {
        appliedMigrations: [
          { version: "20250303232529", name: "initial_schema" },
          { version: "20260905000000", name: "data_mutation_ledger" },
        ],
      },
    },
    spec: { mutations },
  } as DatabaseMutationsEnvelope;
}

const aliasCreate = (aliasPath: string) => ({
  kind: "LocationPathAliasCreate",
  name: aliasPath,
  spec: { alias_path: aliasPath, location_path_id: "cabc1234def5678ghij90kl1" },
});

describe("data-mutation chain generate", () => {
  it("appends stamped, sequenced entries that link to their predecessor", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "chain-"));
    tempDirs.push(root);

    const gen1 = await generateEntry(
      envelope("gov/example/agency", [aliasCreate("/tx/a/")]),
      root,
    );
    expect(gen1.version).toBe("000001");
    expect(gen1.written).toBe(
      path.join(
        root,
        "mutations",
        "000001-gov%2Fexample%2Fagency.DatabaseMutations.yaml",
      ),
    );
    expect(gen1.mutationCount).toBe(1);

    const gen2 = await generateEntry(
      envelope("gov.b", [aliasCreate("/tx/b/")]),
      root,
    );
    expect(gen2.version).toBe("000002");

    const entries = await listEntries(root);
    expect(entries.map((e) => e.version)).toEqual(["000001", "000002"]);
    expect(entries.map((e) => e.previous)).toEqual(["", "000001"]);
    // The schema min-version is the max applied migration at generation.
    expect(entries[0]!.minSchemaVersion).toBe("20260905000000");
  });

  it("appends nothing for an empty diff", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "chain-"));
    tempDirs.push(root);
    const result = await generateEntry(envelope("gov.a", []), root);
    expect(result.mutationCount).toBe(0);
    expect(result.written).toBeUndefined();
    expect(await listEntries(root)).toEqual([]);
  });
});

// The chain entry as `generateEntry` wrote it before it took the envelope in
// memory: the dry import wrote its envelope, with geometry mutations as refs to
// their own files, into its command folder; generate read it back fully
// expanded, stamped it and wrote it again.
async function readBackEntry(
  commandFolder: string,
  inMemory: DatabaseMutationsEnvelope,
  geometry: GeometryMutation[],
  root: string,
): Promise<void> {
  const refs = [];
  for (const { kind, name, spec } of geometry) {
    const io =
      kind === "LocationPathGeometryCreate"
        ? LocationPathGeometryCreate
        : LocationPathGeometryUpdate;
    const written = await io.write(
      path.join(commandFolder, "cmd.DatabaseMutations.records"),
      io.new({
        metadata: { name, namespace: inMemory.metadata.namespace },
        spec: spec as never,
      }) as never,
    );
    refs.push({
      ref: {
        path: path.relative(commandFolder, written.path),
        kind: kind as "LocationPathGeometryCreate",
      },
    });
  }
  const { path: commandCopy } = await DatabaseMutations.write(commandFolder, {
    ...inMemory,
    spec: { mutations: [...inMemory.spec.mutations, ...refs] },
  });
  const read = await DatabaseMutations.read(commandCopy);
  const entries = await listEntries(root);
  const version = String(entries.length + 1).padStart(6, "0");
  await DatabaseMutations.write(chainDir(root), {
    ...read,
    metadata: {
      ...read.metadata,
      name: `${version}-${read.metadata.namespace}`,
      annotations: {
        ...(read.metadata.annotations ?? {}),
        "data-mutation/version": version,
        "data-mutation/previous": entries.at(-1)?.version ?? "",
      },
    },
  });
}

async function filesOf(dir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    files.set(path.relative(dir, full), await readFile(full, "utf8"));
  }
  return files;
}

// Values a source can carry, in the key order a facade emits them.
const personnelCreate = (index: number) => ({
  kind: "PersonnelCreate",
  name: `cperson${String(index).padStart(17, "0")}`,
  spec: {
    id: `cperson${String(index).padStart(17, "0")}`,
    last_name: index % 7 === 0 ? 'O\'Brien: "Jr."' : `Last ${index}`,
    first_name: index % 5 === 0 ? "Zoë\nsecond line" : "Chris",
    middle_name: index % 3 === 0 ? null : "2026-01-01",
    slug: `person-${index}`,
    suffix: undefined,
    data_source_values: {
      last_name: {
        value: { text: `Last ${index}`, count: index, ok: index % 2 === 0 },
        effective_value: [1.5, "yes", "0123", null, "true"],
        source_namespace: "gov/example",
        source_record_id: `record-${index}`,
      },
    },
  },
});

const boundary = (index: number) => ({
  type: "Polygon",
  coordinates: [
    [
      [-97.1 - index / 1000, 30.2],
      [-97.0, 30.2],
      [-97.0, 30.3],
      [-97.1 - index / 1000, 30.2],
    ],
  ],
});

const geometry = (index: number): GeometryMutation =>
  index % 2 === 0
    ? {
        kind: "LocationPathGeometryCreate",
        name: `/zz/${index}/`,
        spec: {
          location_path_id: `/zz/${index}/`,
          geometry: boundary(index),
          sourceLocationPathKey: `/zz/${index}/`,
          selectedYear: 2026,
        },
      }
    : {
        kind: "LocationPathGeometryUpdate",
        name: `/zz/${index}/`,
        spec: {
          operations: [
            {
              action: "set",
              path: "geometry",
              from: JSON.stringify(boundary(index + 1)),
              to: boundary(index),
              reason: "Set LocationPathGeometry geometry.",
              source: {
                namespace: "gov/example",
                command: { name: "cmd" },
                kind: "LocationPathGeometry",
                name: `/zz/${index}/`,
              },
            },
          ],
        },
      };

// An update with set and check operations, timestamps and undefined values,
// and a read, as a facade emits them among creates.
const source = (name: string) => ({
  namespace: "gov/example",
  command: { name: "cmd" },
  kind: "Personnel",
  name,
});
const personnelUpdate = (index: number) => ({
  kind: "PersonnelUpdate",
  name: `cupdate${String(index).padStart(17, "0")}`,
  spec: {
    operations: [
      {
        action: "set",
        path: "last_name",
        from: "Old",
        to: `New ${index}`,
        reason: "Set Personnel last_name.",
        source: source(`record-${index}`),
      },
      {
        action: "check",
        path: "deceased_on",
        value: "2026-12-22T03:19:34.612Z",
        reason: "Expected existing Personnel deceased_on.",
        source: source(`record-${index}`),
      },
      {
        action: "set",
        path: "middle_name",
        from: null,
        to: "Lee",
        reason: "Set Personnel middle_name.",
        source: source(`record-${index}`),
      },
    ],
  },
});
const personnelRead = (index: number) => ({
  kind: "PersonnelRead",
  name: `cread${String(index).padStart(19, "0")}`,
  spec: {},
});
const mixed = (index: number) =>
  index % 11 === 0
    ? personnelRead(index)
    : index % 4 === 0
      ? personnelUpdate(index)
      : personnelCreate(index);

describe("chain entry from the in-memory envelope", () => {
  it.each([
    ["small", 3, 2],
    ["chunked", 12_345, 7],
  ])(
    "writes the same files and bytes as the read-back path for a %s envelope",
    async (_label, personnel, geometries) => {
      const work = await mkdtemp(path.join(tmpdir(), "chain-bytes-"));
      tempDirs.push(work);
      const oldRoot = path.join(work, "old");
      const newRoot = path.join(work, "new");
      const inMemory = (): DatabaseMutationsEnvelope => ({
        apiVersion: "policeconduct.org/intake/v1alpha1",
        kind: "DatabaseMutations",
        // In the order toDatabaseMutations builds it, not the schema order.
        metadata: {
          namespace: "gov/example",
          name: "cmd",
          sourceArtifactsName: "artifacts",
          sourceArtifactsPath: "/work/command/run/gov/example/output/a.yaml",
          sourceArtifactsDigest: "a".repeat(64),
          artifactMutation: {
            path: "a.ArtifactMutations.yaml",
            digest: "b".repeat(64),
          },
          databaseSchema: {
            appliedMigrations: [
              { version: "20250303232529", name: "initial_schema" },
            ],
          },
        },
        spec: {
          mutations: Array.from({ length: personnel }, (_, index) =>
            mixed(index),
          ),
        },
      });
      const shapes = Array.from({ length: geometries }, (_, index) =>
        geometry(index),
      );
      for (const round of [0, 1]) {
        await readBackEntry(
          path.join(work, `command-${round}`),
          inMemory(),
          shapes,
          oldRoot,
        );
        const memory = inMemory();
        memory.spec.mutations.push(
          ...shapes.map(({ kind, name, spec }) => {
            const io =
              kind === "LocationPathGeometryCreate"
                ? LocationPathGeometryCreate
                : LocationPathGeometryUpdate;
            const built = io.new({
              metadata: { name, namespace: "gov/example" },
              spec: spec as never,
            });
            return {
              kind: built.kind,
              name: built.metadata.name,
              spec: built.spec,
            };
          }),
        );
        await generateEntry(memory, newRoot);
      }
      const expected = await filesOf(chainDir(oldRoot));
      expect(expected.size).toBeGreaterThanOrEqual(personnel > 5000 ? 6 : 2);
      const actual = await filesOf(chainDir(newRoot));
      expect([...actual.keys()].sort()).toEqual([...expected.keys()].sort());
      for (const [name, contents] of expected)
        expect(actual.get(name), name).toBe(contents);
    },
    60_000,
  );

  it("appends nothing for an envelope of only reads", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "chain-reads-"));
    tempDirs.push(root);
    const result = await generateEntry(
      envelope("gov.a", [
        { kind: "LocationPathAliasRead", name: "/tx/a/", spec: {} },
      ]),
      root,
    );
    expect(result).toEqual({ mutationCount: 0 });
    expect(await listEntries(root)).toEqual([]);
  });
});
