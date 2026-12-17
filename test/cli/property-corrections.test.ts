import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  loadPropertyCorrections,
  setPropertyCorrection,
} from "../../src/shared/io/property-corrections.js";
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

test("matches typed original values, fills only missing values, and preserves input", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "corrections-"));
  roots.push(root);
  const base = {
    rootDir: root,
    namespace: "org/source/roster",
    kind: "Agency",
    sourceId: "one",
    force: false,
    commandId: "cmd",
  };
  await setPropertyCorrection({
    ...base,
    property: "name",
    from: "OLD",
    value: "New",
  });
  await setPropertyCorrection({
    ...base,
    property: "latitude",
    from: null,
    value: 32,
  });
  expect(
    await readdir(
      path.join(
        root,
        "state",
        "intake",
        "namespaces",
        "org",
        "source",
        "roster",
        "PropertyCorrection",
      ),
    ),
  ).toHaveLength(2);
  const apply = await loadPropertyCorrections(root, "org/source/roster");
  const original = { name: "OLD", latitude: null };
  expect(apply("Agency", "one", original)).toEqual({
    name: "New",
    latitude: 32,
  });
  expect(original).toEqual({ name: "OLD", latitude: null });
  expect(apply("Agency", "one", { name: "Changed", latitude: 0 })).toEqual({
    name: "Changed",
    latitude: 0,
  });
  expect(apply("Agency", "two", original)).toEqual(original);
  expect(apply("Agency", "one", { name: "" })).toEqual({
    name: "",
    latitude: 32,
  });
  await expect(
    setPropertyCorrection({
      ...base,
      property: "name",
      from: "OLD",
      value: "Other",
    }),
  ).rejects.toThrow("--force");
  await setPropertyCorrection({
    ...base,
    property: "name",
    from: "OLD",
    value: "Other",
    force: true,
  });
  expect(
    (await loadPropertyCorrections(root, "org/source/roster"))(
      "Agency",
      "one",
      {
        name: "OLD",
      },
    ),
  ).toEqual({ name: "Other", latitude: 32 });
});

test("canonical correction IO rejects malformed envelopes and multiple active rules", async () => {
  const { PropertyCorrection } =
    await import("../../src/shared/io/PropertyCorrection.js");
  const input = {
    metadata: { name: "test", namespace: "test" },
    spec: {
      subject: { kind: "Agency", name: "one" },
      targetProperty: "name",
      entries: [
        {
          from: null,
          value: "Test",
          commandId: "cmd",
          recordedAt: "2026-09-25T00:00:00.000Z",
        },
      ],
    },
  };
  expect(() =>
    PropertyCorrection.new({
      ...input,
      spec: {
        ...input.spec,
        entries: [...input.spec.entries, ...input.spec.entries],
      },
    }),
  ).toThrow();
  const good = PropertyCorrection.new(input);
  for (const bad of [
    { ...good, apiVersion: "wrong" },
    { ...good, kind: "wrong" },
    { ...good, metadata: { ...good.metadata, extra: true } },
    { ...good, spec: { ...good.spec, extra: true } },
  ])
    expect(PropertyCorrection.schema.safeParse(bad).success).toBe(false);
});

test("persisted date correction resolves the intake date guard without changing raw evidence", async () => {
  const { DataContext } =
    await import("../../src/cli/import/artifacts/data-context.js");
  const { INTAKE_API_VERSION } =
    await import("../../src/shared/io/import-types.js");
  const root = await mkdtemp(path.join(tmpdir(), "date-correction-"));
  roots.push(root);
  await setPropertyCorrection({
    rootDir: root,
    namespace: "test",
    kind: "AgencyPersonnel",
    sourceId: "one",
    property: "end_date",
    from: "2109-02-27",
    value: "2024-02-27",
    commandId: "synthetic-supported-correction",
    force: false,
  });
  const original = { start_date: "2015-04-22", end_date: "2109-02-27" };
  const context = new DataContext({
    validationDate: new Date("2026-10-25T00:00:00Z"),
    applyPropertyCorrections: await loadPropertyCorrections(root, "test"),
  });
  const facade = context.facadeFromSource("AgencyPersonnel", {
    apiVersion: INTAKE_API_VERSION,
    namespace: "test",
    name: "one",
    spec: original,
  });
  expect(facade.raw("end_date")).toBe("2024-02-27");
  expect(original.end_date).toBe("2109-02-27");
  // The date guard passed; this minimal fixture intentionally lacks agency identity.
  await expect(context.toMutations()).rejects.toThrow(
    "source agency_id is missing",
  );
});

test("reports annotations only for corrections that actually match", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "correction-annotations-"));
  roots.push(root);
  await setPropertyCorrection({
    rootDir: root,
    namespace: "test",
    kind: "Agency",
    sourceId: "one",
    property: "name",
    from: "OLD",
    value: "New",
    force: false,
    commandId: "cmd",
  });
  const apply = await loadPropertyCorrections(root, "test");
  const applied: unknown[] = [];
  apply("Agency", "one", { name: "OLD" }, (_field, annotation) =>
    applied.push(annotation),
  );
  apply("Agency", "one", { name: "Other" }, (_field, annotation) =>
    applied.push(annotation),
  );
  expect(applied).toEqual([
    expect.objectContaining({
      field: "name",
      value: "OLD",
      replacement_value: "New",
      type: "correction",
      source_namespace: "test",
      source_record_id: "one",
    }),
  ]);
});

test("applies corrections to values intake fills in without a public annotation", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "correction-internal-"));
  roots.push(root);
  const base = {
    rootDir: root,
    namespace: "test",
    kind: "Agency",
    sourceId: "one",
    from: null,
    force: false,
    commandId: "cmd",
  };
  await setPropertyCorrection({ ...base, property: "latitude", value: 41.9 });
  await setPropertyCorrection({ ...base, property: "longitude", value: -87.6 });
  await setPropertyCorrection({ ...base, property: "name", value: "New" });
  const apply = await loadPropertyCorrections(root, "test");
  const applied: [string, unknown][] = [];
  expect(
    apply(
      "Agency",
      "one",
      { name: null, latitude: null, longitude: null },
      (field, annotation) => applied.push([field, annotation]),
    ),
  ).toEqual({ name: "New", latitude: 41.9, longitude: -87.6 });
  expect(applied).toEqual([
    ["latitude", undefined],
    ["longitude", undefined],
    ["name", expect.objectContaining({ field: "name", type: "correction" })],
  ]);
});
