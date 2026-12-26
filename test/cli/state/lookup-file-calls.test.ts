import { mkdir, mkdtemp, rm } from "node:fs/promises";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { INTAKE_API_VERSION } from "../../../src/shared/io/import-types.js";
import { yamlResourceFileName } from "../../../src/shared/io/resource.js";
import {
  createSourceNameToCanonicalIdLedger,
  resolveSourceNameToCanonicalIdPath,
} from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import {
  readResolvedProperty,
  resolvedPropertyCacheName,
  writeResolvedProperty,
} from "../../../src/cli/state/resolved-property/index.js";

// Counts the file calls a lookup makes; every call still reaches the file system.
vi.mock("node:fs/promises", async (importActual) => {
  const actual = await importActual<typeof import("node:fs/promises")>();
  return {
    ...actual,
    stat: vi.fn(actual.stat),
    readFile: vi.fn(actual.readFile),
  };
});

const namespace = "gov/example";
const roots: string[] = [];
let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "lookup-file-calls-"));
  roots.push(root);
});
afterEach(async () => {
  vi.mocked(fs.stat).mockClear();
  vi.mocked(fs.readFile).mockClear();
  await Promise.all(
    roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

function callsUnder(directory: string) {
  const under = (calls: unknown[][]) =>
    calls.filter(([file]) => String(file).startsWith(directory)).length;
  return {
    stat: under(vi.mocked(fs.stat).mock.calls),
    readFile: under(vi.mocked(fs.readFile).mock.calls),
  };
}

const kindDirectory = (kind: string) =>
  path.join(
    resolveSourceNameToCanonicalIdPath(namespace, { rootDir: root }),
    kind,
  );

describe("SourceNameToCanonicalId lookups", () => {
  test("a present forward record is one file read and the same id", async () => {
    const canonical = await createSourceNameToCanonicalIdLedger({
      rootDir: root,
    }).findOrCreate(namespace, "Agency", "agency-1");
    vi.mocked(fs.readFile).mockClear();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
    expect(await ledger.read(namespace, "Agency", "agency-1")).toBe(canonical);
    expect(callsUnder(kindDirectory("Agency"))).toEqual({
      stat: 0,
      readFile: 1,
    });
  });

  test("a missing forward record is one file read and undefined, and is read again", async () => {
    await mkdir(kindDirectory("Agency"), { recursive: true });
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
    expect(await ledger.read(namespace, "Agency", "absent")).toBeUndefined();
    expect(await ledger.read(namespace, "Agency", "absent")).toBeUndefined();
    expect(callsUnder(kindDirectory("Agency"))).toEqual({
      stat: 0,
      readFile: 2,
    });
  });

  test("a folder at a forward record path fails as before", async () => {
    const file = path.join(
      kindDirectory("Agency"),
      yamlResourceFileName("folder", "SourceNameToCanonicalId"),
    );
    await mkdir(file, { recursive: true });
    await expect(
      createSourceNameToCanonicalIdLedger({ rootDir: root }).read(
        namespace,
        "Agency",
        "folder",
      ),
    ).rejects.toThrow(`SourceNameToCanonicalId path is not a file: ${file}`);
  });

  test("a present reverse record is one file read and the same source id", async () => {
    const sourceId = await createSourceNameToCanonicalIdLedger({
      rootDir: root,
    }).sourceIdFor(namespace, "Agency", "canonical-1");
    vi.mocked(fs.readFile).mockClear();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
    expect(
      await ledger.readSourceName(namespace, "Agency", "canonical-1"),
    ).toBe(sourceId);
    expect(callsUnder(kindDirectory("Agency"))).toEqual({
      stat: 0,
      readFile: 1,
    });
  });

  test("a missing reverse record is undefined, and a folder at its path fails as before", async () => {
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
    expect(
      await ledger.readSourceName(namespace, "Agency", "absent"),
    ).toBeUndefined();
    const file = path.join(
      kindDirectory("Agency"),
      yamlResourceFileName("folder", "CanonicalIdToSourceName"),
    );
    await mkdir(file, { recursive: true });
    await expect(
      ledger.readSourceName(namespace, "Agency", "folder"),
    ).rejects.toThrow(`SourceNameToCanonicalId path is not a file: ${file}`);
  });
});

describe("SourceNameToCanonicalId forward cache for one command", () => {
  test("a second read of the same key in one ledger reads no file", async () => {
    await createSourceNameToCanonicalIdLedger({ rootDir: root }).findOrCreate(
      namespace,
      "Agency",
      "agency-1",
    );
    vi.mocked(fs.readFile).mockClear();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
    const first = await ledger.read(namespace, "Agency", "agency-1");
    expect(await ledger.read(namespace, "Agency", "agency-1")).toBe(first);
    expect(await ledger.findOrCreate(namespace, "Agency", "agency-1")).toBe(
      first,
    );
    expect(callsUnder(kindDirectory("Agency")).readFile).toBe(1);
  });

  test("a minted mapping reads back without a file read", async () => {
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
    const minted = await ledger.findOrCreate(namespace, "Agency", "agency-2");
    const sourceId = await ledger.sourceIdFor(namespace, "Personnel", "c-1");
    vi.mocked(fs.readFile).mockClear();
    expect(await ledger.read(namespace, "Agency", "agency-2")).toBe(minted);
    expect(await ledger.read(namespace, "Personnel", sourceId)).toBe("c-1");
    expect(callsUnder(kindDirectory("Agency")).readFile).toBe(0);
    expect(callsUnder(kindDirectory("Personnel")).readFile).toBe(0);
  });

  test("a key another ledger writes after a miss is found, and a new ledger reads the file again", async () => {
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir: root });
    expect(await ledger.read(namespace, "Agency", "later")).toBeUndefined();
    const written = await createSourceNameToCanonicalIdLedger({
      rootDir: root,
    }).findOrCreate(namespace, "Agency", "later");
    expect(await ledger.read(namespace, "Agency", "later")).toBe(written);
    vi.mocked(fs.readFile).mockClear();
    expect(
      await createSourceNameToCanonicalIdLedger({ rootDir: root }).read(
        namespace,
        "Agency",
        "later",
      ),
    ).toBe(written);
    expect(callsUnder(kindDirectory("Agency")).readFile).toBe(1);
  });
});

describe("ResolvedProperty lookups", () => {
  const subject = {
    apiVersion: INTAKE_API_VERSION,
    kind: "Agency",
    name: "agency-canonical-id",
  } as const;
  const directory = () =>
    path.join(
      root,
      "state",
      "intake",
      "namespaces",
      "intake",
      "ResolvedProperty",
    );

  test("a present record is one file read and the same value", async () => {
    await writeResolvedProperty({
      rootDir: root,
      subject,
      targetProperty: "latitude",
      inputFingerprint: "fingerprint",
      value: 44.9,
    });
    vi.mocked(fs.readFile).mockClear();
    expect(
      await readResolvedProperty({
        rootDir: root,
        subject,
        targetProperty: "latitude",
        inputFingerprint: "fingerprint",
      }),
    ).toBe(44.9);
    expect(callsUnder(directory())).toEqual({ stat: 0, readFile: 1 });
  });

  test("a missing record is one file read and undefined", async () => {
    expect(
      await readResolvedProperty({
        rootDir: root,
        subject,
        targetProperty: "longitude",
        inputFingerprint: "fingerprint",
      }),
    ).toBeUndefined();
    expect(callsUnder(directory())).toEqual({ stat: 0, readFile: 1 });
  });

  test("a folder at a record path fails as before", async () => {
    const file = path.join(
      directory(),
      yamlResourceFileName(
        resolvedPropertyCacheName({ subject, targetProperty: "folder" }),
        "ResolvedProperty",
      ),
    );
    await mkdir(file, { recursive: true });
    await expect(
      readResolvedProperty({
        rootDir: root,
        subject,
        targetProperty: "folder",
        inputFingerprint: "fingerprint",
      }),
    ).rejects.toThrow(`ResolvedProperty path is not a file: ${file}`);
  });
});
