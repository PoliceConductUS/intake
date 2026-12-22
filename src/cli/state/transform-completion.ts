import { assertValidSourceId } from "../../shared/source-namespace.js";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { Artifacts } from "../../shared/io/index.js";
import { readCommandPointer } from "./command-pointer.js";
import { sourceStatePath } from "../../shared/workspace-layout.js";

const Snapshot = z.strictObject({
  directory: z.string().min(1),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
const Completion = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("started") }),
  z.strictObject({
    status: z.literal("complete"),
    input: Snapshot.nullable(),
    outputDigest: z.string().regex(/^[a-f0-9]{64}$/),
    artifactsPath: z.string().min(1),
  }),
]);
type Completion = z.infer<typeof Completion>;
const statePath = (state: string) =>
  path.join(state, "transform-completion.json");

/** Includes file names and bytes: adding, removing, renaming or editing input invalidates a handoff. */
export async function directoryDigest(directory: string): Promise<string> {
  const hash = createHash("sha256");
  async function visit(dir: string): Promise<void> {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort(
      (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    )) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile()) {
        hash.update(JSON.stringify(path.relative(directory, full)));
        hash.update(
          createHash("sha256")
            .update(await readFile(full))
            .digest(),
        );
      } else throw new Error(`Unsupported snapshot entry: ${full}`);
    }
  }
  await visit(directory);
  return hash.digest("hex");
}
async function writeCompletion(
  state: string,
  value: Completion,
): Promise<void> {
  await mkdir(state, { recursive: true });
  await writeFile(
    statePath(state),
    JSON.stringify(Completion.parse(value)) + "\n",
  );
}
export async function beginTransform(state: string): Promise<void> {
  await writeCompletion(state, { status: "started" });
}
/** The latest acquired input, or `acquisition`, with the digest of its files. */
export async function snapshotInput(
  workspace: string,
  state: string,
  standalone: boolean,
  acquisition?: string,
) {
  if (standalone) return null;
  const input =
    acquisition ?? (await readCommandPointer(state, "acquire")).latest;
  if (input === undefined)
    throw new Error("No completed acquisition for transform.");
  const directory = path.resolve(workspace, input);
  return { directory, digest: await directoryDigest(directory) };
}
/** Inside `data reset` the input is hashed once, when the transform starts. */
export async function completeTransform(
  state: string,
  artifactsPath: string,
  input: z.infer<typeof Snapshot> | null,
  { insideReset }: { insideReset?: true } = {},
): Promise<void> {
  if (
    input !== null &&
    insideReset !== true &&
    (await directoryDigest(input.directory)) !== input.digest
  )
    throw new Error("Acquired input changed during transform.");

  await writeCompletion(state, {
    status: "complete",
    input,
    artifactsPath: path.resolve(artifactsPath),
    outputDigest: await Artifacts.integrityDigest(artifactsPath),
  });
}
/** The Artifacts path of the source's recorded successful transform, without
 * verifying its input or output; `requireTransformCompletion` verifies both. */
export async function recordedTransformArtifactsPath(
  workspace: string,
  sourceId: string,
): Promise<string> {
  return (await completedTransform(workspace, sourceId)).artifactsPath;
}

async function completedTransform(
  workspace: string,
  sourceId: string,
): Promise<Extract<Completion, { status: "complete" }>> {
  assertValidSourceId(sourceId);
  const state = sourceStatePath(workspace, sourceId);
  const file = statePath(state);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      throw new Error(
        `No recorded successful transform for ${sourceId}; run intake data transform ${sourceId}.`,
      );
    throw new Error(
      `Cannot read the transform completion of ${sourceId} at ${file}.`,
      { cause: error },
    );
  }
  let record: Completion;
  try {
    record = Completion.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(
      `Cannot read the transform completion of ${sourceId} at ${file}.`,
      { cause: error },
    );
  }
  if (record.status !== "complete")
    throw new Error(
      `No recorded successful transform for ${sourceId}; latest attempt did not complete.`,
    );
  return record;
}

/**
 * Single handoff gate shared by generation and its internal import entry point.
 * Inside `data reset` it checks that the recorded transform read the latest
 * acquisition, without hashing it or digesting the Artifacts again: the
 * reset's transform did both moments before (owner, 2026-12-22).
 */
export async function requireTransformCompletion(
  workspace: string,
  sourceId: string,
  artifactsPath?: string,
  { insideReset }: { insideReset?: true } = {},
): Promise<string> {
  const record = await completedTransform(workspace, sourceId);
  const state = sourceStatePath(workspace, sourceId);
  if (
    artifactsPath !== undefined &&
    path.resolve(artifactsPath) !== record.artifactsPath
  )
    throw new Error(
      `Artifacts do not match the successful transform for ${sourceId}.`,
    );
  if (insideReset === true) {
    if (record.input !== null) {
      const { latest } = await readCommandPointer(state, "acquire");
      if (
        latest === undefined ||
        path.resolve(workspace, latest) !== record.input.directory
      )
        throw new Error(
          `Acquired input changed since successful transform for ${sourceId}.`,
        );
    }
    return record.artifactsPath;
  }
  if (record.input !== null) {
    const current = await snapshotInput(workspace, state, false);
    if (
      current === null ||
      current.directory !== record.input.directory ||
      current.digest !== record.input.digest
    )
      throw new Error(
        `Acquired input changed since successful transform for ${sourceId}.`,
      );
  }
  if (
    (await Artifacts.integrityDigest(record.artifactsPath)) !==
    record.outputDigest
  )
    throw new Error(
      `Artifacts changed since successful transform for ${sourceId}.`,
    );
  return record.artifactsPath;
}
