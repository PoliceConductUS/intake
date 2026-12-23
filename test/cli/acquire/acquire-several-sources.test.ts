import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runIntake } from "../../../src/cli/index.js";
import { readLogRecords, wasLogOpen } from "../command-log.js";

let root: string;
let workspace: string;

async function writeSource(sourceId: string, body: string): Promise<void> {
  const sourceDir = path.join(root, "sources", sourceId);
  await mkdir(sourceDir, { recursive: true });
  await writeFile(
    path.join(sourceDir, "intake.source.ts"),
    `export const source = { async acquire({ logger }) { ${body} } };`,
  );
}

// The command folder that holds the output of `sourceId`, with its log.
async function commandLogOf(
  sourceId: string,
): Promise<{ folder: string; logPath: string } | undefined> {
  for (const name of await readdir(path.join(workspace, "command"))) {
    const folder = path.join(workspace, "command", name);
    if ((await readdir(folder)).includes(sourceId))
      return {
        folder,
        logPath: path.join(folder, `${name.split("-").at(-1)}.log`),
      };
  }
  return undefined;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "acquire-several-"));
  workspace = path.join(root, "workspace");
  await mkdir(workspace);
  vi.stubEnv("INTAKE_WORKSPACE", workspace);
  vi.stubEnv("DATABASE_URL", "");
  vi.spyOn(process, "cwd").mockReturnValue(root);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

test("an acquire of several sources writes a log in each source's own command folder and stops at the first source that fails", async () => {
  await writeSource("alpha", 'logger.info("alpha: acquired");');
  await writeSource(
    "bravo",
    'logger.info("bravo: started"); throw new Error("bravo failed");',
  );
  await writeSource("charlie", 'logger.info("charlie: acquired");');

  const result = await runIntake(["data", "acquire", "*"]);

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toBe(
    "bravo failed\nintake data acquire failed on source bravo\n",
  );
  expect(await readdir(path.join(workspace, "command"))).toHaveLength(2);
  const alpha = await commandLogOf("alpha");
  const bravo = await commandLogOf("bravo");
  expect(alpha).toBeDefined();
  expect(bravo).toBeDefined();
  expect(alpha!.folder).not.toBe(bravo!.folder);
  expect(await commandLogOf("charlie")).toBeUndefined();
  expect(
    (await readLogRecords(alpha!.logPath)).map((record) => record.msg),
  ).toEqual(["alpha: acquired"]);
  const bravoRecords = await readLogRecords(bravo!.logPath);
  expect(bravoRecords.map((record) => record.msg)).toEqual([
    "bravo: started",
    undefined,
  ]);
  expect(bravoRecords.at(-1)).toMatchObject({
    level: 50,
    error: { message: "bravo failed" },
  });
  expect(await wasLogOpen(alpha!.logPath)).toBe(false);
  expect(await wasLogOpen(bravo!.logPath)).toBe(false);
});
