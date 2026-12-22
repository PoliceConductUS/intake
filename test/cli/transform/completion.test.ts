import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  writeFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { generateOneSource } from "../../../src/cli/data/source-pipeline.js";
import { importArtifacts } from "../../../src/cli/import/artifacts/config.js";
import { Artifacts } from "../../../src/shared/io/index.js";
import {
  readCommandPointer,
  writeCommandPointer,
} from "../../../src/cli/state/command-pointer.js";
import { recordCompletedAcquisition } from "../../../src/cli/acquire/acquisition-completion.js";
import { Command } from "../../../src/shared/io/Command.js";
import type { SourceTransform } from "../../../src/cli/transform/source-transform.js";

// A test may set a fixture transform for a source, which produces Agencies;
// every other source loads its real transform.
const fixtureTransforms = vi.hoisted(() => new Map<string, SourceTransform>());
vi.mock(
  "../../../src/cli/transform/load-source-module.js",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../src/cli/transform/load-source-module.js")
      >();
    return {
      ...actual,
      loadSourceModule: async (sourceId: string, sourcesRoot: string) =>
        fixtureTransforms.get(sourceId) ??
        actual.loadSourceModule(sourceId, sourcesRoot),
      loadSourceProduces: async (sourceId: string, sourcesRoot: string) =>
        fixtureTransforms.has(sourceId)
          ? ["Agencies"]
          : actual.loadSourceProduces(sourceId, sourcesRoot),
    };
  },
);
const roots: string[] = [];
afterEach(async () => {
  fixtureTransforms.clear();
  await Promise.all(
    roots.splice(0).map((p) => rm(p, { recursive: true, force: true })),
  );
});
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "completion-"));
  roots.push(root);
  const input = path.join(root, "input");
  await mkdir(input);
  await writeFile(path.join(input, "data.csv"), "x");
  await writeCommandPointer(
    path.join(root, "state", "gov/texas/tcole"),
    "acquire",
    { latest: "input" },
  );
  const written = await Artifacts.write(
    path.join(root, "command", "old", "gov/texas/tcole", "output"),
    Artifacts.new({
      metadata: { name: "old", namespace: "gov/texas/tcole" },
      spec: {
        artifacts: [
          {
            kind: "Agencies",
            spec: {
              records: { agency: { spec: { name: "Test", state: "TX" } } },
            },
          },
        ],
      },
    }),
  );
  return {
    root,
    input,
    artifactsPath: written.path,
    env: { INTAKE_WORKSPACE: root },
  };
}
it("rejects helper-created artifacts before invoking import", async () => {
  const f = await fixture();
  const result = await importArtifacts({
    artifactsPath: f.artifactsPath,
    env: f.env,
    commandName: "reject",
    commandDirectory: path.join(f.root, "mutations"),
    dryImport: true,
  });
  expect(result).toMatchObject({
    ok: false,
    error: expect.objectContaining({
      message: expect.stringMatching(/successful transform/i),
    }),
  });
  await expect(
    import("node:fs/promises").then((fs) =>
      fs.access(path.join(f.root, "mutations")),
    ),
  ).rejects.toThrow();
});
it("rejects unrecorded transform output instead of selecting by mtime", async () => {
  const f = await fixture();
  const result = await generateOneSource("gov/texas/tcole", f.env);
  expect(result).toHaveProperty(
    "error.stderr",
    expect.stringMatching(/successful transform/i),
  );
});

import {
  beginTransform,
  completeTransform,
  requireTransformCompletion,
  snapshotInput,
} from "../../../src/cli/state/transform-completion.js";
import { transformOneSource } from "../../../src/cli/data/source-pipeline.js";
async function completed() {
  const f = await fixture();
  const state = path.join(f.root, "state", "gov/texas/tcole");
  await completeTransform(
    state,
    f.artifactsPath,
    await snapshotInput(f.root, state, false),
  );
  return { ...f, state };
}
it("accepts the exact completed acquired snapshot and artifacts", async () => {
  const f = await completed();
  expect(await requireTransformCompletion(f.root, "gov/texas/tcole")).toBe(
    f.artifactsPath,
  );
});
it.each(["edit", "add", "rename"])(
  "rejects %s to acquired input",
  async (change) => {
    const f = await completed();
    if (change === "rename")
      await import("node:fs/promises").then((fs) =>
        fs.rename(
          path.join(f.input, "data.csv"),
          path.join(f.input, "renamed.csv"),
        ),
      );
    else
      await writeFile(
        path.join(f.input, change === "edit" ? "data.csv" : "extra.csv"),
        "changed",
      );
    await expect(
      requireTransformCompletion(f.root, "gov/texas/tcole"),
    ).rejects.toThrow(/input changed/i);
  },
);
it("rejects a newly selected acquired snapshot with identical bytes", async () => {
  const f = await completed();
  await mkdir(path.join(f.root, "new"));
  await writeFile(path.join(f.root, "new", "data.csv"), "x");
  await writeCommandPointer(f.state, "acquire", { latest: "new" });
  await expect(
    requireTransformCompletion(f.root, "gov/texas/tcole"),
  ).rejects.toThrow(/input changed/i);
});
it.each(["envelope", "referenced output"])(
  "rejects altered %s bytes",
  async (which) => {
    const f = await completed();
    await writeFile(
      which === "envelope"
        ? f.artifactsPath
        : path.join(
            path.dirname(f.artifactsPath),
            (
              (await Artifacts.read(f.artifactsPath, { raw: true })).spec
                .artifacts[0] as { ref: { path: string } }
            ).ref.path,
          ),
      "changed",
    );
    await expect(
      requireTransformCompletion(f.root, "gov/texas/tcole"),
    ).rejects.toThrow(/artifacts changed|malformed|sha256/i);
  },
);
it("does not fall back after a newer failed transform", async () => {
  const f = await completed();
  await beginTransform(f.state);
  await expect(
    requireTransformCompletion(f.root, "gov/texas/tcole"),
  ).rejects.toThrow(/latest attempt did not complete/i);
});
it("invalidates prior output before source input discovery fails", async () => {
  const f = await completed();
  await writeCommandPointer(f.state, "acquire", {});
  await expect(transformOneSource("gov/texas/tcole", f.env)).rejects.toThrow(
    /no acquired input/,
  );
  await expect(
    requireTransformCompletion(f.root, "gov/texas/tcole"),
  ).rejects.toThrow(/latest attempt did not complete/i);
});
it("accepts explicitly completed standalone output without acquired inputs", async () => {
  const f = await fixture();
  const state = path.join(f.root, "state", "org/policeconduct/manual");
  await completeTransform(state, f.artifactsPath, null);
  expect(
    await requireTransformCompletion(f.root, "org/policeconduct/manual"),
  ).toBe(f.artifactsPath);
});
it("rejects an alternate artifacts file even with identical bytes", async () => {
  const f = await completed();
  const alternate = path.join(f.root, "alternate.yaml");
  await writeFile(
    alternate,
    await import("node:fs/promises").then((fs) => fs.readFile(f.artifactsPath)),
  );
  await expect(
    requireTransformCompletion(f.root, "gov/texas/tcole", alternate),
  ).rejects.toThrow(/do not match/i);
});

import { buildTransformSourceDeps } from "../../../src/cli/transform/index.js";
it("does not stamp a completed acquisition for unrelated consumed paths", async () => {
  const f = await fixture();
  const unrelated = path.join(f.root, "unrelated.csv");
  await writeFile(unrelated, "other");
  const deps = await buildTransformSourceDeps(
    "gov/texas/tcole",
    [unrelated],
    f.env,
    {
      commandArgs: ["data", "transform", "gov/texas/tcole"],
      terminal: false,
    },
  );
  await expect(deps.beginCompletion()).rejects.toThrow(
    /paths must exactly match/i,
  );
  await expect(
    requireTransformCompletion(f.root, "gov/texas/tcole"),
  ).rejects.toThrow(/latest attempt did not complete/i);
});
it("runs the declared manual source without an acquisition snapshot", async () => {
  const f = await fixture();
  const result = await transformOneSource("org/policeconduct/manual", f.env);
  expect(result).toHaveProperty("artifactsPath");
  expect(
    await requireTransformCompletion(f.root, "org/policeconduct/manual"),
  ).toBe((result as { artifactsPath: string }).artifactsPath);
});

it("validates a source id before touching completion state", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "invalid-source-"));
  roots.push(root);
  const workspace = path.join(root, "workspace");
  await mkdir(workspace);
  const victim = path.join(root, "victim");
  await mkdir(victim);
  const file = path.join(victim, "transform-completion.json");
  await writeFile(file, "important");
  await expect(
    transformOneSource("../../victim", { INTAKE_WORKSPACE: workspace }),
  ).rejects.toThrow(/Invalid source/);
  expect(
    await import("node:fs/promises").then((fs) => fs.readFile(file, "utf8")),
  ).toBe("important");
  expect(
    await import("node:fs/promises").then((fs) => fs.readdir(workspace)),
  ).toEqual([]);
});
it("allows a separately audited correction after completing transform", async () => {
  const f = await fixture();
  const { path: artifactsPath } = await Artifacts.write(
    path.join(f.root, "correction-output"),
    Artifacts.new({
      metadata: { name: "correctable", namespace: "gov/texas/tcole" },
      spec: {
        artifacts: [
          {
            kind: "Agencies",
            spec: {
              records: { agency: { spec: { name: "Original", state: "TX" } } },
            },
          },
        ],
      },
    }),
  );
  await completeTransform(
    path.join(f.root, "state", "gov/texas/tcole"),
    artifactsPath,
    null,
  );
  const { ArtifactMutations } =
    await import("../../../src/cli/import/artifacts/io/ArtifactMutations.js");
  await ArtifactMutations.write(
    path.dirname(artifactsPath),
    ArtifactMutations.new({
      metadata: { name: "correctable", namespace: "manual" },
      spec: {
        mutations: [
          {
            target: {
              namespace: "gov/texas/tcole",
              command: { name: "correctable" },
              kind: "Agency",
              name: "agency",
            },
            operations: [
              {
                action: "set",
                path: "name",
                value: "Corrected",
                reason: "Source correction",
                source: {
                  namespace: "gov/texas/tcole",
                  command: { name: "correctable" },
                  kind: "Agencies",
                  name: "agency",
                },
              },
            ],
          },
        ],
      },
    }),
  );
  const result = await importArtifacts({
    artifactsPath,
    env: f.env,
    commandName: "correction-import",
    commandDirectory: path.join(f.root, "mutations"),
    dryImport: true,
  });
  // The real importer must reach its existing correction stage, not fail completion.
  expect(result).toEqual({
    ok: false,
    error: expect.objectContaining({
      message: expect.stringMatching(/DATABASE_URL/),
    }),
  });
  expect(await requireTransformCompletion(f.root, "gov/texas/tcole")).toBe(
    artifactsPath,
  );
});

it("rejects changed streamed record bytes before mutation creation", async () => {
  const f = await fixture();
  const output = path.join(f.root, "streamed");
  await mkdir(output);
  const { createEmitSink } =
    await import("../../../src/cli/transform/emit-sink.js");
  const sink = createEmitSink(output, "gov/texas/tcole");
  await sink.emit("LocationPathGeometries", "test", {
    location_path_id: "test",
    sourceLocationPathKey: "test",
    geometry: { type: "Point", coordinates: [0, 0] },
  });
  const { path: artifactsPath } = await Artifacts.write(
    output,
    Artifacts.new({
      metadata: { name: "streamed", namespace: "gov/texas/tcole" },
      spec: { artifacts: await sink.flush() },
    }),
  );
  await completeTransform(
    path.join(f.root, "state", "gov/texas/tcole"),
    artifactsPath,
    null,
  );
  const root = await Artifacts.read(artifactsPath, { raw: true });
  const collection = path.resolve(
    output,
    (root.spec.artifacts[0] as { ref: { path: string } }).ref.path,
  );
  const { LocationPathGeometries } =
    await import("../../../src/shared/io/index.js");
  const raw = await LocationPathGeometries.read(collection, { raw: true });
  const record = Object.values(raw.spec.records)[0] as {
    ref: { path: string };
  };
  await writeFile(
    path.resolve(path.dirname(collection), record.ref.path),
    "changed",
  );
  const mutations = path.join(f.root, "mutations");
  const result = await importArtifacts({
    artifactsPath,
    env: f.env,
    commandName: "reject",
    commandDirectory: mutations,
    dryImport: true,
  });
  expect(result).toMatchObject({
    ok: false,
    error: expect.objectContaining({
      message: expect.stringMatching(/sha256|malformed/),
    }),
  });
  await expect(
    import("node:fs/promises").then((fs) => fs.access(mutations)),
  ).rejects.toThrow();
});

it("rejects invalid source IDs before the dependency builder creates state", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "invalid-builder-"));
  roots.push(root);
  const workspace = path.join(root, "workspace");
  await mkdir(workspace);
  await expect(
    buildTransformSourceDeps(
      "../../victim",
      [],
      { INTAKE_WORKSPACE: workspace },
      { commandArgs: [], terminal: false },
    ),
  ).rejects.toThrow(/Invalid source/);
  await expect(
    import("node:fs/promises").then((fs) =>
      fs.access(path.join(root, "victim")),
    ),
  ).rejects.toThrow();
});

it("generation rejects Artifacts altered after their successful transform", async () => {
  const f = await completed();
  await writeFile(
    f.artifactsPath,
    `${await import("node:fs/promises").then((fs) =>
      fs.readFile(f.artifactsPath, "utf8"),
    )}\n# altered\n`,
  );
  const result = await generateOneSource("gov/texas/tcole", f.env);
  expect(result).toHaveProperty(
    "error.stderr",
    expect.stringMatching(/artifacts changed since successful transform/i),
  );
});

async function twoAcquisitions() {
  const root = await mkdtemp(path.join(tmpdir(), "acquisitions-"));
  roots.push(root);
  const source = "gov/irvingtx/arrests";
  const folder = (run: string) => path.join("command", run, source, "output");
  const runs = [
    "2026-01-01T00-00-00-000Z-older",
    "2026-02-01T00-00-00-000Z-newer",
  ];
  for (const run of runs) {
    const output = path.join(root, folder(run));
    await mkdir(output, { recursive: true });
    await writeFile(path.join(output, "data.csv"), run);
    await recordCompletedAcquisition(output);
    await Command.write(
      path.join(root, "command", run),
      Command.new({
        metadata: { name: run, namespace: source },
        spec: {
          args: ["data", "acquire", source],
          statePath: "../../state",
          path: ".",
          sharedIoRoot: "io",
        },
      }),
    );
  }
  const state = path.join(root, "state", source);
  const [older, newer] = runs.map(folder) as [string, string];
  await writeCommandPointer(state, "acquire", { latest: newer });
  return { root, source, state, older, newer, env: { INTAKE_WORKSPACE: root } };
}
it("reads the acquisition it is given, and generate still needs the latest", async () => {
  const f = await twoAcquisitions();
  // The fixture transform writes one agency named by the content of the file
  // it reads, so the Artifacts show which acquisition was read.
  const read: string[][] = [];
  fixtureTransforms.set(f.source, async ({ paths }) => {
    read.push(paths);
    const name = await readFile(paths[0]!, "utf8");
    return {
      accounting: [],
      artifacts: [
        {
          kind: "Agencies",
          records: { agency: { spec: { name, state: "TX" } } },
        },
      ],
    };
  });
  const older = await transformOneSource(
    f.source,
    f.env,
    false,
    undefined,
    f.older,
  );
  if (!("artifactsPath" in older))
    throw new Error(older.error.stderr ?? "transform failed");
  expect(read).toEqual([[path.join(f.root, f.older, "data.csv")]]);
  const written = await Artifacts.read(older.artifactsPath);
  expect(written.spec.artifacts).toMatchObject([
    {
      kind: "Agencies",
      spec: {
        records: {
          agency: {
            metadata: { name: "agency" },
            spec: { name: "2026-01-01T00-00-00-000Z-older", state: "TX" },
          },
        },
      },
    },
  ]);
  expect((await readCommandPointer(f.state, "acquire")).latest).toBe(f.newer);
  await expect(requireTransformCompletion(f.root, f.source)).rejects.toThrow(
    /input changed/i,
  );
  const newer = await transformOneSource(f.source, f.env);
  if (!("artifactsPath" in newer))
    throw new Error(newer.error.stderr ?? "transform failed");
  expect(await requireTransformCompletion(f.root, f.source)).toBe(
    newer.artifactsPath,
  );
});
it("gives the transform the files of the named acquisition", async () => {
  const f = await twoAcquisitions();
  await transformOneSource(f.source, f.env, false, undefined, f.older);
  const commands = await readdir(path.join(f.root, "command"));
  const run = commands.find((name) => !/older|newer/.test(name))!;
  const file = (await readdir(path.join(f.root, "command", run))).find((name) =>
    name.endsWith(".Command.yaml"),
  )!;
  const command = await Command.read(path.join(f.root, "command", run, file));
  expect(command.spec.args).toEqual([
    "data",
    "transform",
    f.source,
    path.join(f.root, f.older, "data.csv"),
  ]);
});
it("refuses a folder that is not a completed acquisition and keeps the last transform", async () => {
  const f = await twoAcquisitions();
  const { path: artifactsPath } = await Artifacts.write(
    path.join(f.root, "artifacts"),
    Artifacts.new({
      metadata: { name: "last", namespace: f.source },
      spec: { artifacts: [] },
    }),
  );
  await completeTransform(
    f.state,
    artifactsPath,
    await snapshotInput(f.root, f.state, false),
  );
  for (const wrong of [
    path.join("command", "none", f.source, "output"),
    path.join(f.root, f.older),
  ])
    await expect(
      transformOneSource(f.source, f.env, false, undefined, wrong),
    ).rejects.toThrow(/is not a completed acquisition/);
  expect(await requireTransformCompletion(f.root, f.source)).toBe(
    artifactsPath,
  );
});
it("refuses an acquisition for a source that has none", async () => {
  const f = await fixture();
  await expect(
    transformOneSource(
      "org/policeconduct/submissions",
      f.env,
      false,
      undefined,
      "command/a/org/policeconduct/submissions/output",
    ),
  ).rejects.toThrow(/has no acquisitions/);
});

it("inside a reset, generate reads the recorded transform without hashing its input or digesting its Artifacts", async () => {
  const f = await completed();
  await writeFile(path.join(f.input, "data.csv"), "changed");
  await writeFile(f.artifactsPath, "changed");
  expect(
    await requireTransformCompletion(f.root, "gov/texas/tcole", undefined, {
      insideReset: true,
    }),
  ).toBe(f.artifactsPath);
  await expect(
    requireTransformCompletion(f.root, "gov/texas/tcole"),
  ).rejects.toThrow(/input changed/i);
});
it("inside a reset, generate still rejects a newly selected acquired snapshot and other Artifacts", async () => {
  const f = await completed();
  await expect(
    requireTransformCompletion(
      f.root,
      "gov/texas/tcole",
      path.join(f.root, "alternate.yaml"),
      { insideReset: true },
    ),
  ).rejects.toThrow(/do not match/i);
  await mkdir(path.join(f.root, "new"));
  await writeFile(path.join(f.root, "new", "data.csv"), "x");
  await writeCommandPointer(f.state, "acquire", { latest: "new" });
  await expect(
    requireTransformCompletion(f.root, "gov/texas/tcole", undefined, {
      insideReset: true,
    }),
  ).rejects.toThrow(/input changed/i);
});
it.each([
  [{ insideReset: true as const }, undefined],
  [{}, "Acquired input changed during transform."],
])(
  "a transform with %j fails on an input changed during it: %s",
  async (options, failure) => {
    const f = await fixture();
    const deps = await buildTransformSourceDeps(
      "gov/texas/tcole",
      [path.join(f.input, "data.csv")],
      f.env,
      {
        commandArgs: ["data", "transform", "gov/texas/tcole"],
        terminal: false,
        ...options,
      },
    );
    await deps.beginCompletion();
    await writeFile(path.join(f.input, "data.csv"), "changed");
    const completion = deps.complete(f.artifactsPath);
    if (failure === undefined) await completion;
    else await expect(completion).rejects.toThrow(failure);
  },
);
