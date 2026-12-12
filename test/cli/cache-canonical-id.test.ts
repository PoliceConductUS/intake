import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runIntake } from "../../src/cli/index.js";
import { Command } from "../../src/shared/io/Command.js";
import { SourceNameToCanonicalId } from "../../src/cli/state/source-name-to-canonical-id/SourceNameToCanonicalId.js";
import { createSourceNameToCanonicalIdLedger } from "../../src/cli/state/source-name-to-canonical-id/index.js";

let workspace: string;
beforeEach(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), "cache-canonical-id-"));
  vi.stubEnv("INTAKE_WORKSPACE", workspace);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(workspace, { recursive: true, force: true });
});
const args = (sourceId = "postal-inspection", canonicalId = "federal-id") => [
  "cache",
  "canonical-id",
  "test.source",
  "FederalAgency",
  sourceId,
  canonicalId,
  "--evidence",
  "federal-agencies.yaml#postal-inspection",
];

test("maps a source name to a canonical ID created by another source", async () => {
  const result = await runIntake(args());
  expect(result.exitCode).toBe(0);
  const output = JSON.parse(result.stdout!);
  expect(output.canonicalId).toBe("federal-id");
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
  expect(
    await ledger.read("test.source", "FederalAgency", "postal-inspection"),
  ).toBe("federal-id");
  expect(
    await ledger.readSourceName("test.source", "FederalAgency", "federal-id"),
  ).toBe("postal-inspection");
  const [directory] = await readdir(path.join(workspace, "command"));
  const commandDir = path.join(workspace, "command", directory);
  const commandFile = (await readdir(commandDir)).find((file) =>
    file.endsWith(".Command.yaml"),
  )!;
  const command = await Command.read(path.join(commandDir, commandFile));
  expect(command.spec.args).toEqual(args());
  const audit = await SourceNameToCanonicalId.read(output.provenancePath);
  expect(audit.spec).toEqual({
    kind: "FederalAgency",
    canonicalId: "federal-id",
  });
  expect(audit.metadata.annotations).toMatchObject({
    operation: "canonical-id",
    evidence: "federal-agencies.yaml#postal-inspection",
    commandId: command.metadata.name,
  });
});

test("replaying the same mapping succeeds", async () => {
  expect((await runIntake(args())).exitCode).toBe(0);
  expect((await runIntake(args())).exitCode).toBe(0);
});

test("refuses a source name that maps to another canonical ID", async () => {
  expect((await runIntake(args())).exitCode).toBe(0);
  const result = await runIntake(args("postal-inspection", "other-id"));
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(
    "Source test.source/FederalAgency/postal-inspection already maps to federal-id, not other-id.",
  );
});

test("refuses a canonical ID that already has another source name", async () => {
  expect((await runIntake(args())).exitCode).toBe(0);
  const result = await runIntake(args("second-name", "federal-id"));
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(
    "Canonical ID federal-id already has the source name postal-inspection in test.source/FederalAgency.",
  );
});

test("refuses an unknown kind and a missing evidence reference", async () => {
  const unknown = await runIntake([
    "cache",
    "canonical-id",
    "test.source",
    "NotAKind",
    "a",
    "b",
    "--evidence",
    "x",
  ]);
  expect(unknown.exitCode).toBe(1);
  const missing = await runIntake(args().slice(0, 6));
  expect(missing.exitCode).not.toBe(0);
});
