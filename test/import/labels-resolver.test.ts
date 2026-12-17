import { expect, test } from "vitest";
import { buildFacadeForKind } from "../../src/cli/import/artifacts/facades/resolver-registry.js";

// The explanation ledger holds one mapping: source name "working-before-license"
// in namespace "gov/texas/tcole".
function backend() {
  return {
    findCanonicalId: async ({
      kind,
      sourceId,
    }: {
      kind: string;
      sourceId: string;
    }) =>
      kind === "LicensingAuthorityExplanation" &&
      sourceId === "working-before-license"
        ? "explanation-canonical-id"
        : undefined,
    findOrCreateCanonicalId: async () => "canonical-id",
    businessKeyId: async (_key: string, resolve: () => Promise<string>) =>
      resolve(),
    mintId: () => "canonical-id",
    existingRow: async () => undefined,
    findForeignKeyTarget: () => undefined,
    getLocationPathByPath: async () => undefined,
    findRowsByColumns: async () => [],
  };
}

function facade(kind: "LicenseAction" | "AgencyPersonnel", labels: unknown) {
  const built = buildFacadeForKind(kind, {
    source: {
      namespace: "gov/texas/tcole",
      name: "row-1",
      commandName: "test",
    },
    backend: backend(),
  });
  built.merge({ labels });
  return built;
}

test("a label without an explanation passes through", async () => {
  const labels = [{ text: "Adverse Action", tone: "warning" }];
  expect(await facade("LicenseAction", labels).value("labels")).toEqual(labels);
});

test("an empty list stays empty, removing every label", async () => {
  expect(await facade("AgencyPersonnel", []).value("labels")).toEqual([]);
});

test("explanation_id resolves from source name to canonical id", async () => {
  const labels = [
    {
      text: "Started 31 days before license granted",
      tone: "warning",
      explanation_id: "working-before-license",
    },
  ];
  expect(await facade("AgencyPersonnel", labels).value("labels")).toEqual([
    { ...labels[0], explanation_id: "explanation-canonical-id" },
  ]);
});

test("an unknown explanation fails the import", async () => {
  const labels = [
    { text: "Started 31 days", tone: "warning", explanation_id: "missing" },
  ];
  await expect(
    facade("AgencyPersonnel", labels).value("labels"),
  ).rejects.toThrow(
    'AgencyPersonnel gov/texas/tcole/row-1 has a label linked to LicensingAuthorityExplanation "missing", which does not exist in namespace gov/texas/tcole.',
  );
});

test("a label with another tone is rejected", async () => {
  await expect(
    facade("LicenseAction", [{ text: "x", tone: "info" }]).value("labels"),
  ).rejects.toThrow();
});
