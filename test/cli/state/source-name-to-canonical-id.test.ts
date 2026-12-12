import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { INTAKE_API_VERSION } from "../../../src/shared/io/import-types.js";
import { yamlResourceFileName } from "../../../src/shared/io/resource.js";
import {
  createSourceNameToCanonicalIdLedger,
  resolveSourceNameToCanonicalIdPath,
} from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import { SourceNameToCanonicalId } from "../../../src/cli/state/source-name-to-canonical-id/SourceNameToCanonicalId.js";

async function createTempRoot(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "intake-mappings-"));
}

async function writeMappingRecord(
  rootDir: string,
  namespace: string,
  entityDirectory: string,
  sourceName: string,
  contents: string,
): Promise<string> {
  const mappingPath = path.join(
    resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
    entityDirectory,
    yamlResourceFileName(sourceName, "SourceNameToCanonicalId"),
  );
  await mkdir(path.dirname(mappingPath), { recursive: true });
  await writeFile(mappingPath, contents);
  return mappingPath;
}

describe("SourceNameToCanonicalId records", () => {
  test("resolves namespace com/site/my/mnitservices/post-license-search to the intake-owned SourceNameToCanonicalId directory", () => {
    const rootDir = "/tmp/intake-test-root";

    expect(
      resolveSourceNameToCanonicalIdPath(
        "com/site/my/mnitservices/post-license-search",
        { rootDir },
      ),
    ).toBe(
      path.join(
        rootDir,
        "state",
        "intake",
        "namespaces",
        "com/site/my/mnitservices/post-license-search",
      ),
    );
  });

  test("read returns undefined for a source key with no record file", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    await expect(
      ledger.read(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        "agency-1",
      ),
    ).resolves.toBe(undefined);
  });

  test("findOrCreate persists a recovered ID in both directions and does not resolve it again", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });
    expect(
      await ledger.findOrCreate(
        "intake",
        "License",
        "holding",
        async () => "existing-license-id",
      ),
    ).toBe("existing-license-id");
    const reopened = createSourceNameToCanonicalIdLedger({ rootDir });
    expect(
      await reopened.findOrCreate("intake", "License", "holding", async () => {
        throw new Error("must reuse mapping");
      }),
    ).toBe("existing-license-id");
    expect(
      await reopened.sourceIdFor("intake", "License", "existing-license-id"),
    ).toBe("holding");
  });

  test("failed ID recovery leaves no mapping", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });
    await expect(
      ledger.findOrCreate("intake", "License", "holding", async () => {
        throw new Error("lookup failed");
      }),
    ).rejects.toThrow("lookup failed");
    expect(await ledger.read("intake", "License", "holding")).toBeUndefined();
  });

  test("findOrCreate rejects instead of returning an ID when mapping persistence fails", async () => {
    const rootDir = await createTempRoot();
    const directory = path.join(
      resolveSourceNameToCanonicalIdPath("intake", { rootDir }),
      "License",
    );
    await mkdir(directory, { recursive: true });
    // A directory at the reverse record's file path makes the real writer fail.
    await mkdir(
      path.join(
        directory,
        yamlResourceFileName("existing-license-id", "CanonicalIdToSourceName"),
      ),
    );
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });
    await expect(
      ledger.findOrCreate(
        "intake",
        "License",
        "holding",
        async () => "existing-license-id",
      ),
    ).rejects.toThrow();
  });

  test("findOrCreate mints a stable cuid2 that a later read and findOrCreate reuse", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    const minted = await ledger.findOrCreate(
      "com/site/my/mnitservices/post-license-search",
      "Agency",
      "agency-1",
    );
    expect(minted).toMatch(/^[a-z][a-z0-9]+$/);

    // durably persisted: a fresh accessor over the same root reads it back
    const reopened = createSourceNameToCanonicalIdLedger({ rootDir });
    await expect(
      reopened.read(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        "agency-1",
      ),
    ).resolves.toBe(minted);
    await expect(
      reopened.findOrCreate(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        "agency-1",
      ),
    ).resolves.toBe(minted);
  });

  test("keys identity by namespace: the same source id in two namespaces is distinct", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    const mnId = await ledger.findOrCreate(
      "com/site/my/mnitservices/post-license-search",
      "Agency",
      "101100",
    );
    const txId = await ledger.findOrCreate(
      "gov/texas/tcole",
      "Agency",
      "101100",
    );

    expect(mnId).not.toBe(txId);
    await expect(
      ledger.read(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        "101100",
      ),
    ).resolves.toBe(mnId);
    await expect(
      ledger.read("gov/texas/tcole", "Agency", "101100"),
    ).resolves.toBe(txId);
  });

  test("keys identity by kind: a record is not found under a different kind", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    await ledger.findOrCreate(
      "com/site/my/mnitservices/post-license-search",
      "Agency",
      "shared-key",
    );

    await expect(
      ledger.read(
        "com/site/my/mnitservices/post-license-search",
        "Personnel",
        "shared-key",
      ),
    ).resolves.toBe(undefined);
  });

  test("rejects malformed per-record mapping YAML", async () => {
    const rootDir = await createTempRoot();
    const mappingPath = await writeMappingRecord(
      rootDir,
      "com/site/my/mnitservices/post-license-search",
      "Agency",
      "agency-1",
      "canonicalId: [\n",
    );
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    await expect(
      ledger.read(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        "agency-1",
      ),
    ).rejects.toThrow(
      `SourceNameToCanonicalId does not have the layout its writer produces: ${mappingPath}`,
    );
  });

  test("rejects SourceNameToCanonicalId records with type-specific properties", async () => {
    const rootDir = await createTempRoot();
    const mappingPath = await writeMappingRecord(
      rootDir,
      "com/site/my/mnitservices/post-license-search",
      "Agency",
      "agency-1",
      [
        `apiVersion: ${INTAKE_API_VERSION}`,
        "kind: SourceNameToCanonicalId",
        "metadata:",
        "  name: agency-1",
        "  namespace: com/site/my/mnitservices/post-license-search",
        "spec:",
        "  kind: Agency",
        "  canonicalId: agency-canonical-1",
        "  slug: agency-one",
        "",
      ].join("\n"),
    );
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    await expect(
      ledger.read(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        "agency-1",
      ),
    ).rejects.toThrow(
      `SourceNameToCanonicalId does not have the layout its writer produces: ${mappingPath}`,
    );
  });

  test("rejects mapping files with mismatched metadata namespace", async () => {
    const rootDir = await createTempRoot();
    const mappingPath = await writeMappingRecord(
      rootDir,
      "com/site/my/mnitservices/post-license-search",
      "Agency",
      "agency-1",
      [
        `apiVersion: ${INTAKE_API_VERSION}`,
        "kind: SourceNameToCanonicalId",
        "metadata:",
        "  name: agency-1",
        "  namespace: other-source",
        "spec:",
        "  kind: Agency",
        "  canonicalId: agency-canonical-1",
        "",
      ].join("\n"),
    );
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    await expect(
      ledger.read(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        "agency-1",
      ),
    ).rejects.toThrow(
      `SourceNameToCanonicalId namespace other-source does not match expected namespace com/site/my/mnitservices/post-license-search: ${mappingPath}`,
    );
  });
});

describe("SourceNameToCanonicalId fixed-layout lookup", () => {
  const namespace = "gov/texas/tcole";

  test.each([
    ["plain", "agency-1", "agency-canonical-1"],
    ["numeric", "1439659", "123"],
    ["boolean-looking", "true", "null"],
    [
      "folded long",
      "1726049|491207|Telecommunications Operator|Telecommunications Operator License|2024-08-28|",
      "a3wlnioe1snd26ld3e1if265",
    ],
    ["quoted", "it's: #1", "x"],
    [
      "single-quoted folded",
      "Sheriff's Office: Patrol Division of the County of Multnomah, Oregon, United States of America",
      "x",
    ],
    [
      "double-quoted folded",
      '@Patrol Division of the County of Multnomah, Oregon, United States of America\\ "Sheriff"',
      "x",
    ],
    [
      "double-quoted folded escapes",
      '- Patrol Division:\tof the County of Multnomah, Oregon, United States of America "Sheriff" é',
      "x",
    ],
    ["url", "https://example.test/a b?c=d", "u1"],
    ["yes", "yes", "on"],
    ["literal with a blank line", "Sheriff\n\nPatrol", "x"],
    ["literal with an indented line", "Sheriff\n  Patrol\n    Unit", "x"],
    ["literal with a whitespace-only line", "Sheriff\n  \nPatrol", "x"],
    ["literal with a line separator", "Sheriff\u2028\nPatrol", "x"],
    ["quoted with a carriage return", "Sheriff\r\nPatrol", "x"],
    [
      "multi-line",
      "AuthorityLicense\nlicensing_authority_id=authority-id\nname=Peace Officer",
      "f7h2fdtb0tn2a1ja7srpa1sm",
    ],
  ])(
    "reads the %s record its writer produces",
    async (_label, sourceName, canonicalId) => {
      const rootDir = await createTempRoot();
      const directory = path.join(
        resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
        "Agency",
      );
      await SourceNameToCanonicalId.write(
        directory,
        SourceNameToCanonicalId.new({
          metadata: { name: sourceName, namespace },
          spec: { kind: "Agency", canonicalId },
        }),
      );
      const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

      await expect(ledger.read(namespace, "Agency", sourceName)).resolves.toBe(
        canonicalId,
      );
    },
  );

  test("reads a record the writer produced with annotations", async () => {
    const rootDir = await createTempRoot();
    const directory = path.join(
      resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
      "Personnel",
    );
    await SourceNameToCanonicalId.write(
      directory,
      SourceNameToCanonicalId.new({
        metadata: {
          name: "1439659",
          namespace,
          annotations: {
            "identity-correction/reason":
              "Confirmed True-name boolean decoding error; restore original production identity",
            "identity-correction/retired-id": "q54ikqgnh8gq4a4jvjupy206",
          },
        },
        spec: { kind: "Personnel", canonicalId: "cm7a0bgvd19zfewvg6hx6mu6g" },
      }),
    );
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    await expect(ledger.read(namespace, "Personnel", "1439659")).resolves.toBe(
      "cm7a0bgvd19zfewvg6hx6mu6g",
    );
  });

  test.each([
    [
      "reordered keys",
      [
        `apiVersion: ${INTAKE_API_VERSION}`,
        "kind: SourceNameToCanonicalId",
        "metadata:",
        "  namespace: gov/texas/tcole",
        "  name: agency-1",
        "spec:",
        "  kind: Agency",
        "  canonicalId: agency-canonical-1",
        "",
      ],
    ],
    [
      "flow mapping",
      [
        `apiVersion: ${INTAKE_API_VERSION}`,
        "kind: SourceNameToCanonicalId",
        "metadata: { name: agency-1, namespace: gov/texas/tcole }",
        "spec: { kind: Agency, canonicalId: agency-canonical-1 }",
        "",
      ],
    ],
    [
      "needlessly quoted value",
      [
        `apiVersion: ${INTAKE_API_VERSION}`,
        "kind: SourceNameToCanonicalId",
        "metadata:",
        "  name: agency-1",
        "  namespace: gov/texas/tcole",
        "spec:",
        "  kind: Agency",
        '  canonicalId: "agency-canonical-1"',
        "",
      ],
    ],
    [
      "comment",
      [
        `apiVersion: ${INTAKE_API_VERSION}`,
        "kind: SourceNameToCanonicalId",
        "metadata:",
        "  name: agency-1",
        "  namespace: gov/texas/tcole",
        "spec:",
        "  kind: Agency",
        "  canonicalId: agency-canonical-1 # minted",
        "",
      ],
    ],
    [
      "unquoted number",
      [
        `apiVersion: ${INTAKE_API_VERSION}`,
        "kind: SourceNameToCanonicalId",
        "metadata:",
        "  name: agency-1",
        "  namespace: gov/texas/tcole",
        "spec:",
        "  kind: Agency",
        "  canonicalId: 123",
        "",
      ],
    ],
  ])("rejects a record with a %s", async (_label, lines) => {
    const rootDir = await createTempRoot();
    const mappingPath = await writeMappingRecord(
      rootDir,
      namespace,
      "Agency",
      "agency-1",
      lines.join("\n"),
    );
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    await expect(ledger.read(namespace, "Agency", "agency-1")).rejects.toThrow(
      `SourceNameToCanonicalId does not have the layout its writer produces: ${mappingPath}`,
    );
  });
});

describe("CanonicalIdToSourceName reverse lookup (ADR 0023)", () => {
  test("sourceIdFor mints a stable source id that persists and resolves forward to the canonical", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    const canonicalId = "agency-canonical-42";
    const sourceId = await ledger.sourceIdFor(
      "com/courtlistener/www/api",
      "Agency",
      canonicalId,
    );
    expect(sourceId).toMatch(/^[a-z][a-z0-9]+$/);

    // a fresh accessor over the same root returns the same source id...
    const reopened = createSourceNameToCanonicalIdLedger({ rootDir });
    await expect(
      reopened.sourceIdFor("com/courtlistener/www/api", "Agency", canonicalId),
    ).resolves.toBe(sourceId);
    // ...and the minted source id resolves forward to the canonical it came from
    await expect(
      reopened.read("com/courtlistener/www/api", "Agency", sourceId),
    ).resolves.toBe(canonicalId);
  });

  test("round-trips a created entity: sourceIdFor returns the id findOrCreate was given", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    const canonicalId = await ledger.findOrCreate(
      "com/site/my/mnitservices/post-license-search",
      "Agency",
      "agency-1",
    );

    // the reverse of a mapping created forward hands back the source's own id,
    // not a fresh mint — across a reopened ledger (no in-memory cache to lean on)
    const reopened = createSourceNameToCanonicalIdLedger({ rootDir });
    await expect(
      reopened.sourceIdFor(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        canonicalId,
      ),
    ).resolves.toBe("agency-1");
  });

  test("keys the reverse by namespace and kind", async () => {
    const rootDir = await createTempRoot();
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });

    const canonicalId = "shared-canonical";
    const courtlistenerId = await ledger.sourceIdFor(
      "com/courtlistener/www/api",
      "Agency",
      canonicalId,
    );
    const clearinghouseId = await ledger.sourceIdFor(
      "net/clearinghouse/api",
      "Agency",
      canonicalId,
    );
    const personnelId = await ledger.sourceIdFor(
      "com/courtlistener/www/api",
      "AgencyPersonnel",
      canonicalId,
    );

    expect(new Set([courtlistenerId, clearinghouseId, personnelId]).size).toBe(
      3,
    );
  });
});
