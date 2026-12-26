import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { recordedTransformArtifactsPath } from "../../../src/cli/state/transform-completion.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
async function workspace(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "transform-completion-"));
  roots.push(root);
  return root;
}

it("says no transform is recorded when the source has no completion file", async () => {
  await expect(
    recordedTransformArtifactsPath(await workspace(), "gov/texas/tcole"),
  ).rejects.toThrow(
    "No recorded successful transform for gov/texas/tcole; run intake data transform gov/texas/tcole.",
  );
});

it.each([
  ["is not JSON", "{"],
  ["does not have the shape of a completion", '{"status":"done"}'],
])(
  "gives the real error, with its cause, when the completion file %s",
  async (_name, text) => {
    const root = await workspace();
    const state = path.join(root, "state", "gov/texas/tcole");
    await mkdir(state, { recursive: true });
    const file = path.join(state, "transform-completion.json");
    await writeFile(file, text);
    const failure = await recordedTransformArtifactsPath(
      root,
      "gov/texas/tcole",
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      `Cannot read the transform completion of gov/texas/tcole at ${file}.`,
    );
    expect((failure as Error).cause).toBeInstanceOf(Error);
  },
);

it("gives the real error, with its cause, when the completion file cannot be read", async () => {
  const root = await workspace();
  const file = path.join(
    root,
    "state",
    "gov/texas/tcole",
    "transform-completion.json",
  );
  await mkdir(file, { recursive: true });
  const failure = await recordedTransformArtifactsPath(
    root,
    "gov/texas/tcole",
  ).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect((failure as Error).message).toBe(
    `Cannot read the transform completion of gov/texas/tcole at ${file}.`,
  );
  expect(((failure as Error).cause as NodeJS.ErrnoException).code).toBe(
    "EISDIR",
  );
});

it("says the latest attempt did not complete when the transform only started", async () => {
  const root = await workspace();
  const state = path.join(root, "state", "gov/texas/tcole");
  await mkdir(state, { recursive: true });
  await writeFile(
    path.join(state, "transform-completion.json"),
    '{"status":"started"}',
  );
  await expect(
    recordedTransformArtifactsPath(root, "gov/texas/tcole"),
  ).rejects.toThrow(
    "No recorded successful transform for gov/texas/tcole; latest attempt did not complete.",
  );
});
