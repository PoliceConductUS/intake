import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runIntake } from "../../src/cli/index.js";
import { Command } from "../../src/shared/io/Command.js";
import { SourceNameToCanonicalId } from "../../src/cli/state/source-name-to-canonical-id/SourceNameToCanonicalId.js";
import {
  createSourceNameToCanonicalIdLedger,
  resolveSourceNameToCanonicalIdPath,
} from "../../src/cli/state/source-name-to-canonical-id/index.js";
import { onlyCommandLog, readLogRecords, wasLogOpen } from "./command-log.js";

let workspace: string;
beforeEach(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), "cache-alias-"));
  vi.stubEnv("INTAKE_WORKSPACE", workspace);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(workspace, { recursive: true, force: true });
});
const args = (kind = "LicenseAction", newName = "official-action") => [
  "cache",
  "alias",
  "test.source",
  kind,
  newName,
  "old-case-label",
  "--evidence",
  "verified-mapping.json#row-1",
];

test.each(["LicenseAction", "CoverageLink"] as const)(
  "aliases %s with the existing canonical ID, reverse name, and command evidence",
  async (kind) => {
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
    await ledger.findOrCreate(
      "test.source",
      kind,
      "old-case-label",
      async () => "existing-id",
    );
    const result = await runIntake(args(kind));
    expect(result.exitCode).toBe(0);
    const output = JSON.parse(result.stdout!);
    expect(output).toMatchObject({
      canonicalId: "existing-id",
      reverseSourceName: "official-action",
    });
    const fresh = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
    expect(await fresh.read("test.source", kind, "old-case-label")).toBe(
      "existing-id",
    );
    expect(await fresh.read("test.source", kind, "official-action")).toBe(
      "existing-id",
    );
    expect(await fresh.sourceIdFor("test.source", kind, "existing-id")).toBe(
      "official-action",
    );
    const directories = await readdir(path.join(workspace, "command"));
    expect(directories).toHaveLength(1);
    const commandDir = path.join(workspace, "command", directories[0]);
    const commandFile = (await readdir(commandDir)).find((file) =>
      file.endsWith(".Command.yaml"),
    )!;
    const command = await Command.read(path.join(commandDir, commandFile));
    expect(command.spec.args).toEqual(args(kind));
    const audit = await SourceNameToCanonicalId.read(output.provenancePath);
    expect(audit.spec).toEqual({ kind, canonicalId: "existing-id" });
    expect(audit.metadata).toMatchObject({
      name: "official-action",
      namespace: "test.source",
      annotations: {
        existingSourceName: "old-case-label",
        evidence: "verified-mapping.json#row-1",
        commandId: command.metadata.name,
      },
    });
  },
);

test("rejects a missing original mapping without creating the new mapping", async () => {
  const result = await runIntake(args());
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toMatch(/existing.*mapping.*missing/i);
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
  expect(
    await ledger.read("test.source", "LicenseAction", "official-action"),
  ).toBeUndefined();
});

test("rejects a new key belonging to a different canonical ID without changing either mapping", async () => {
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
  await ledger.findOrCreate(
    "test.source",
    "LicenseAction",
    "old-case-label",
    async () => "original-id",
  );
  await ledger.findOrCreate(
    "test.source",
    "LicenseAction",
    "official-action",
    async () => "different-id",
  );
  const result = await runIntake(args());
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toMatch(/already maps.*different-id/);
  expect(
    await ledger.read("test.source", "LicenseAction", "old-case-label"),
  ).toBe("original-id");
  expect(
    await ledger.read("test.source", "LicenseAction", "official-action"),
  ).toBe("different-id");
});

test("replay is a no-op even after another alias became the preferred reverse name", async () => {
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
  await ledger.findOrCreate(
    "test.source",
    "LicenseAction",
    "old-case-label",
    async () => "existing-id",
  );
  expect((await runIntake(args())).exitCode).toBe(0);
  expect((await runIntake(args("LicenseAction", "later-name"))).exitCode).toBe(
    0,
  );
  const result = await runIntake(args());
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout!)).toMatchObject({
    canonicalId: "existing-id",
    reverseSourceName: "later-name",
  });
  const fresh = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
  expect(
    await fresh.sourceIdFor("test.source", "LicenseAction", "existing-id"),
  ).toBe("later-name");
});

test("replay with forward-only mappings fails without minting a reverse source or writing command output", async () => {
  const directory = path.join(
    resolveSourceNameToCanonicalIdPath("test.source", { rootDir: workspace }),
    "LicenseAction",
  );
  for (const name of ["old-case-label", "official-action"])
    await SourceNameToCanonicalId.write(
      directory,
      SourceNameToCanonicalId.new({
        metadata: { name, namespace: "test.source" },
        spec: { kind: "LicenseAction", canonicalId: "existing-id" },
      }),
    );
  const before = (await readdir(directory)).sort();
  const result = await runIntake(args());
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toMatch(/reverse.*mapping.*missing/i);
  expect((await readdir(directory)).sort()).toEqual(before);
  expect(await readdir(workspace)).toEqual(["state"]);
});

test("alias writes <command-name>.log in its command folder", async () => {
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
  await ledger.findOrCreate(
    "test.source",
    "LicenseAction",
    "old-case-label",
    async () => "existing-id",
  );
  expect((await runIntake(args())).exitCode).toBe(0);
  const { logPath } = await onlyCommandLog(workspace);
  expect(await readLogRecords(logPath)).toEqual([]);
  expect(await wasLogOpen(logPath)).toBe(false);
});

test("alias records the error that ended it as the last record of its log", async () => {
  const ledger = createSourceNameToCanonicalIdLedger({ rootDir: workspace });
  await ledger.findOrCreate(
    "test.source",
    "LicenseAction",
    "old-case-label",
    async () => "existing-id",
  );
  const directory = path.join(
    resolveSourceNameToCanonicalIdPath("test.source", { rootDir: workspace }),
    "LicenseAction",
  );
  await chmod(directory, 0o500);
  let result;
  try {
    result = await runIntake(args());
  } finally {
    await chmod(directory, 0o700);
  }
  expect(result.exitCode).toBe(1);
  const { logPath } = await onlyCommandLog(workspace);
  const records = await readLogRecords(logPath);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    level: 50,
    error: {
      message: result.stderr!.trim(),
      stack: expect.stringContaining("EACCES"),
    },
  });
  expect(await wasLogOpen(logPath)).toBe(false);
});
