import { afterEach, expect, test, vi } from "vitest";
import { DataContext } from "../../../src/cli/import/artifacts/data-context.js";
import { PersonnelEducationUpdate } from "../../../src/cli/import/artifacts/io/PersonnelEducationUpdate.js";
import { INTAKE_API_VERSION } from "../../../src/shared/io/import-types.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const stored = {
  name: "Training",
  completion_date: "2026-01-01",
  credits: 1,
  sponsor_name: "Sponsor",
  sponsor_instructor: null,
};

function context(courses: Record<string, Record<string, unknown>>) {
  const c = new DataContext({
    commandName: "profile",
    client: {
      connect: async () => {},
      end: async () => {},
      query: async (sql, params) => ({
        rows: sql.includes("personnel_education") ? [{ id: params?.[0] }] : [],
      }),
    },
    validationDate: new Date("2026-10-29"),
  });
  for (const [name, spec] of Object.entries(courses)) {
    const values = (fields: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(fields).map(([field, value]) => [
          field,
          {
            value,
            effective_value: value,
            source_namespace: "profile",
            source_record_id: name,
          },
        ]),
      );
    c.facadeFromSource("PersonnelEducation", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "profile",
      name,
      action: "PATCH",
      selector: { id: name },
      current: {
        id: name,
        personnel_id: "person",
        ...stored,
        data_source_values: values(stored),
      },
      spec,
    });
  }
  return c;
}

test("an update of only checks is built without the update schema check and dropped", async () => {
  const schemaChecked = vi.spyOn(PersonnelEducationUpdate, "new");
  const c = context({ same: stored });
  const [update] = await c.toMutations();
  expect(schemaChecked).not.toHaveBeenCalled();
  expect(update).toMatchObject({
    apiVersion: INTAKE_API_VERSION,
    kind: "PersonnelEducationUpdate",
    metadata: { namespace: "profile", name: "same" },
  });
  expect(
    (update!.spec as { operations: { action: string }[] }).operations.every(
      ({ action }) => action === "check",
    ),
  ).toBe(true);
  expect(await context({ same: stored }).toDatabaseMutationItems()).toEqual([]);
});

test("an update with a set is schema-checked and emitted as before", async () => {
  const schemaChecked = vi.spyOn(PersonnelEducationUpdate, "new");
  const changed = { ...stored, credits: 2 };
  const items = await context({
    same: stored,
    changed,
  }).toDatabaseMutationItems();
  expect(schemaChecked).toHaveBeenCalledTimes(1);
  const built = schemaChecked.mock.results[0]!.value as {
    kind: string;
    metadata: { name: string };
    spec: unknown;
  };
  expect(items).toEqual([
    { kind: built.kind, name: built.metadata.name, spec: built.spec },
  ]);
  expect(items[0]).toMatchObject({
    kind: "PersonnelEducationUpdate",
    name: "changed",
  });
});
