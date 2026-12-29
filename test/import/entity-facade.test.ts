import { describe, it, expect } from "vitest";
import {
  buildFacadeForKind,
  isRegistryKind,
  identityColumnForKind,
} from "../../src/cli/import/artifacts/facades/resolver-registry.js";
import { RECORD_KINDS_IN_DEPENDENCY_ORDER } from "../../src/shared/io/entity-specs.js";
import type { EntityFacadeBackend } from "../../src/cli/import/artifacts/facades/entity-facade.js";

// A backend whose canonical id is derived from the source id so assertions are
// deterministic, with an optional current-row map for the update path and a
// fixed FK-target resolver.
function backend(
  current?: Record<string, Record<string, unknown>>,
  rowsByKind?: Record<string, Array<Record<string, unknown>>>,
): {
  backend: EntityFacadeBackend;
} {
  return {
    backend: {
      findCanonicalId: async () => undefined,
      findOrCreateCanonicalId: async ({ sourceId }) => `canon:${sourceId}`,
      businessKeyId: (_key, resolve) => resolve(),
      mintId: () => "minted-id",
      existingRow: async (id) => current?.[id],
      findForeignKeyTarget: ({ kind, sourceId }) => ({
        value: async () => `fk:${kind}:${sourceId}`,
      }),
      getLocationPathByPath: async (path) => ({
        location_path_id: `lp:${path}`,
        level: "state",
      }),
      findRowsByColumns: async (kind, constraints) =>
        (rowsByKind?.[kind] ?? []).filter((row) =>
          Object.entries(constraints).every(([column, constraint]) =>
            Array.isArray(constraint)
              ? constraint.includes(String(row[column]))
              : String(row[column]) === constraint,
          ),
        ),
    },
  };
}

const source = {
  namespace: "com/site/my/mnitservices/post-license-search",
  name: "0031|PB24-1-01",
};

describe("existing records retain mutable fields", () => {
  it.each([
    {
      kind: "LocationPath",
      current: {
        path: "/zz/",
        level: "state",
        display_name: "Original",
        parent_location_path_id: null,
      },
      desired: {
        path: "/zz/",
        level: "state",
        display_name: "Revised",
        parent_location_path_id: null,
      },
      field: "display_name",
      from: "Original",
      to: "Revised",
    },
    {
      kind: "LocationPathAlias",
      current: {
        alias_path: "/alias/",
        location_path_id: "fk:LocationPath:old",
      },
      desired: { alias_path: "/alias/", location_path_id: "new" },
      field: "location_path_id",
      from: "fk:LocationPath:old",
      to: "fk:LocationPath:new",
    },
    {
      kind: "ReviewPersonnel",
      current: {
        review_id: "fk:Review:report",
        agency_personnel_id: "assignment-id",
        rating_overall: 1,
      },
      desired: {
        review_id: "report",
        agency_personnel_id: "assignment",
        rating_overall: 5,
      },
      field: "rating_overall",
      from: 1,
      to: 5,
    },
  ])(
    "$kind compares changed fields instead of emitting a read",
    async ({ kind, current, desired, field, from, to }) => {
      const deps = backend();
      deps.backend.findCanonicalId = async ({ kind }) =>
        kind === "ReviewPersonnel" ? "link-id" : "assignment-id";
      const facade = buildFacadeForKind(kind, {
        source: { ...source, commandName: "edit" },
        current,
        ...deps,
      });
      facade.merge(desired);
      expect(await facade.toMutation()).toMatchObject({
        kind: `${kind}Update`,
        spec: {
          operations: expect.arrayContaining([
            expect.objectContaining({ action: "set", path: field, from, to }),
          ]),
        },
      });
    },
  );
});

describe("EntityFacade via the license action facade", () => {
  it.each(["allegation", "violation", "finding", "chief_action", "sanction"])(
    "preserves omitted %s while permitting explicit null",
    async (field) => {
      const current = {
        license_id: "fk:License:0031|Peace Officer",
        labels: [],
        action: "SACO",
        [field]: "Existing analyzed narrative",
      };
      const makeFacade = () =>
        buildFacadeForKind("LicenseAction", {
          source: { ...source, commandName: "refresh" },
          ...backend({ "canon:0031|PB24-1-01": current }),
        });
      const retained = makeFacade();
      retained.merge({
        license_id: "0031|Peace Officer",
        labels: [],
        action: "POST Disciplinary Action",
      });
      const retainedMutation = (await retained.toMutation()) as {
        spec: { operations: Array<{ path: string }> };
      };
      expect(
        retainedMutation.spec.operations.some((op) => op.path === field),
      ).toBe(false);
      const cleared = makeFacade();
      cleared.merge({
        license_id: "0031|Peace Officer",
        labels: [],
        action: "POST Disciplinary Action",
        [field]: null,
      });
      expect(await cleared.toMutation()).toMatchObject({
        spec: {
          operations: expect.arrayContaining([
            expect.objectContaining({
              action: "set",
              path: field,
              from: "Existing analyzed narrative",
              to: null,
            }),
          ]),
        },
      });
    },
  );

  it("emits a create envelope with resolved id and passthrough columns", async () => {
    const facade = buildFacadeForKind("LicenseAction", {
      source,
      ...backend(),
    });
    facade.merge({
      license_id: "0031|Peace Officer",
      labels: [],
      action: "SACO",
      action_date: "2024-03-01",
      end_date: "2026-03-01",
      case_number: "PB24-1-01",
    });

    const mutation = (await facade.toMutation()) as {
      kind: string;
      spec: Record<string, unknown>;
    };
    expect(mutation.kind).toBe("LicenseActionCreate");
    expect(mutation.spec).toMatchObject({
      id: "canon:0031|PB24-1-01",
      license_id: "fk:License:0031|Peace Officer",
      labels: [],
      action: "SACO",
      action_date: "2024-03-01",
      end_date: "2026-03-01",
      case_number: "PB24-1-01",
    });
  });

  it("emits an update with check/set operations against the current row", async () => {
    const facade = buildFacadeForKind("LicenseAction", {
      source: { ...source, commandName: "cmd-1" },
      ...backend({
        "canon:0031|PB24-1-01": {
          license_id: "fk:License:0031|Peace Officer",
          labels: [],
          action: "SACO",
          action_date: "2020-01-01",
          end_date: null,
          case_number: "PB24-1-01",
        },
      }),
    });
    facade.merge({
      license_id: "0031|Peace Officer",
      labels: [],
      action: "SACO",
      action_date: "2024-03-01",
      end_date: "2026-03-01",
      case_number: "PB24-1-01",
    });

    const mutation = (await facade.toMutation()) as {
      kind: string;
      spec: Record<string, unknown>;
    };
    expect(mutation.kind).toBe("LicenseActionUpdate");
    const ops = (
      mutation.spec as { operations: { action: string; path: string }[] }
    ).operations;
    const byPath = Object.fromEntries(ops.map((o) => [o.path, o.action]));
    // unchanged column → check; changed column → set.
    expect(byPath.action).toBe("check");
    expect(byPath.action_date).toBe("set");
    expect(byPath.end_date).toBe("set");
  });

  it("omits a field the source did not provide, never overwriting it", async () => {
    const facade = buildFacadeForKind("LicenseAction", {
      source: { ...source, commandName: "cmd-1" },
      ...backend({
        "canon:0031|PB24-1-01": {
          license_id: "fk:License:0031|Peace Officer",
          labels: [],
          action: "SACO",
          action_date: "2024-03-01",
          end_date: "2026-03-01",
          case_number: "PB24-1-01",
        },
      }),
    });
    // end_date is absent — this source does not manage it, so it must not
    // appear in the update (the existing value is left untouched).
    facade.merge({
      license_id: "0031|Peace Officer",
      labels: [],
      action: "SACO",
      action_date: "2024-03-01",
      case_number: "PB24-1-01",
    });

    const mutation = (await facade.toMutation()) as {
      spec: { operations: { path: string }[] };
    };
    const paths = mutation.spec.operations.map((op) => op.path);
    expect(paths).not.toContain("end_date");
  });

  it("writes an explicit null so a source can clear a field", async () => {
    const facade = buildFacadeForKind("LicenseAction", {
      source: { ...source, commandName: "cmd-1" },
      ...backend({
        "canon:0031|PB24-1-01": {
          license_id: "fk:License:0031|Peace Officer",
          labels: [],
          action: "SACO",
          action_date: "2024-03-01",
          end_date: "2026-03-01",
          case_number: "PB24-1-01",
        },
      }),
    });
    facade.merge({
      license_id: "0031|Peace Officer",
      labels: [],
      action: "SACO",
      action_date: "2024-03-01",
      end_date: null,
      case_number: "PB24-1-01",
    });

    const mutation = (await facade.toMutation()) as {
      spec: { operations: { path: string; action: string; to?: unknown }[] };
    };
    const op = mutation.spec.operations.find(
      (candidate) => candidate.path === "end_date",
    );
    expect(op?.action).toBe("set");
    expect(op?.to).toBeNull();
  });

  it("resolves foreign keys through the backend target", async () => {
    const facade = buildFacadeForKind("LicenseAction", {
      source,
      ...backend(),
    });
    facade.merge({
      license_id: "0031|Peace Officer",
      action: "SACO",
      labels: [],
    });

    const mutation = (await facade.toMutation()) as {
      kind: string;
      spec: Record<string, unknown>;
    };
    expect(mutation.spec).toMatchObject({
      license_id: "fk:License:0031|Peace Officer",
    });
  });
});

describe("selector-resolved partial update (ADR 0034)", () => {
  it("resolves an officer by selector and sets only the provided field", async () => {
    const rowsByKind = {
      Agency: [{ id: "irving", name: "Irving Police Department" }],
      Personnel: [
        { id: "p-markham", first_name: "James", last_name: "Markham" },
      ],
      AgencyPersonnel: [
        { id: "ap-markham", agency_id: "irving", personnel_id: "p-markham" },
      ],
    };
    const current = {
      "ap-markham": { id: "ap-markham", badge_number: null },
    };
    const facade = buildFacadeForKind("AgencyPersonnel", {
      source: {
        namespace: "org/policeconduct/manual",
        name: "markham-badge",
        commandName: "manual-badge-backfill",
        action: "PATCH",
        selector: {
          agency: { name: "Irving Police Department" },
          personnel: { first_name: "James", last_name: "Markham" },
        },
      },
      ...backend(current, rowsByKind),
    });
    facade.merge({ badge_number: "1379" });

    const mutation = (await facade.toMutation()) as {
      kind: string;
      metadata: { name: string };
      spec: {
        operations: Array<{ action: string; path: string; to?: unknown }>;
      };
    };

    // The selector materialized to the officer's real id (the mutation's target).
    expect(mutation.kind).toBe("AgencyPersonnelUpdate");
    expect(mutation.metadata.name).toBe("ap-markham");
    // Only badge_number is written — the untouched foreign keys are never resolved.
    const sets = mutation.spec.operations.filter((op) => op.action === "set");
    expect(sets).toEqual([
      expect.objectContaining({ path: "badge_number", to: "1379" }),
    ]);
  });
});

describe("partial update by name (ADR 0034)", () => {
  const irving = "gov/irvingtx/arrests";
  // The source's own ID of each of the two rows, as the ledger maps them.
  const mapped: Record<string, string> = {
    "own-id-of-torres": "ap-torres",
    "own-id-of-torres-l": "ap-torres-l",
  };
  function byName(name: string, created: string[]) {
    const base = backend({
      "ap-torres": {
        id: "ap-torres",
        badge_number: null,
        title: "Peace Officer",
      },
      "ap-torres-l": {
        id: "ap-torres-l",
        badge_number: null,
        title: "Peace Officer",
      },
    }).backend;
    return buildFacadeForKind("AgencyPersonnel", {
      source: {
        namespace: irving,
        name,
        commandName: "transform",
        action: "PATCH",
      },
      backend: {
        ...base,
        findCanonicalId: async ({ namespace, kind, sourceId }) =>
          namespace === irving && kind === "AgencyPersonnel"
            ? mapped[sourceId]
            : undefined,
        findOrCreateCanonicalId: async ({ sourceId }) => {
          created.push(sourceId);
          return `canon:${sourceId}`;
        },
        mintId: () => {
          created.push("minted");
          return "minted-id";
        },
      },
    });
  }

  it("updates only the fields given on the row the name is mapped to", async () => {
    const created: string[] = [];
    const facade = byName("own-id-of-torres", created);
    facade.merge({ badge_number: "1257" });

    const mutation = (await facade.toMutation()) as {
      kind: string;
      metadata: { name: string };
      spec: {
        operations: Array<{ action: string; path: string; to?: unknown }>;
      };
    };

    // Two officers have the same first and last name; the name tells them apart.
    expect(mutation.kind).toBe("AgencyPersonnelUpdate");
    expect(mutation.metadata.name).toBe("ap-torres");
    expect(
      mutation.spec.operations.filter((op) => op.action === "set"),
    ).toEqual([expect.objectContaining({ path: "badge_number", to: "1257" })]);
    expect(created).toEqual([]);
  });

  it("fails for a name that is not mapped, and makes no ID", async () => {
    const created: string[] = [];
    const facade = byName("own-id-of-nobody", created);
    facade.merge({ badge_number: "1257" });

    await expect(facade.toMutation()).rejects.toThrow(
      "AgencyPersonnel PATCH by name: gov/irvingtx/arrests/own-id-of-nobody is mapped to no AgencyPersonnel in namespace gov/irvingtx/arrests.",
    );
    expect(created).toEqual([]);
  });

  it("still fails for POST", async () => {
    const facade = buildFacadeForKind("AgencyPersonnel", {
      source: { namespace: irving, name: "own-id-of-torres", action: "POST" },
      ...backend(),
    });
    facade.merge({ badge_number: "1257" });
    await expect(facade.toMutation()).rejects.toThrow(
      "AgencyPersonnel POST by name is not yet implemented",
    );
  });
});

describe("registry coverage and identity", () => {
  // The generic builder must own every entity kind except the stream-only ones,
  // so a kind a source emits is never silently dropped for want of a hand-list
  // entry.
  const STREAM_ONLY = new Set(["LocationPathGeometry"]);

  for (const kind of RECORD_KINDS_IN_DEPENDENCY_ORDER) {
    it(`${kind} is ${STREAM_ONLY.has(kind) ? "stream-only (no facade)" : "buildable by the registry"}`, () => {
      expect(isRegistryKind(kind)).toBe(!STREAM_ONLY.has(kind));
    });
  }

  it("keys self-natural-key tables on their primary-key column", () => {
    // Independent oracle: these tables' primary keys are natural, not a cuid id.
    expect(identityColumnForKind("LocationPath")).toBe("location_path_id");
    expect(identityColumnForKind("LocationPathAlias")).toBe("alias_path");
    // A cuid-keyed table falls through to the id column.
    expect(identityColumnForKind("Agency")).toBe("id");
  });
});

describe("shared structured-text whitespace resolution", () => {
  it.each(["com/site/my/mnitservices/post-license-search", "gov/texas/tcole"])(
    "normalizes assignment titles for %s without changing raw input",
    async (namespace) => {
      const facade = buildFacadeForKind("AgencyPersonnel", {
        source: { namespace, name: "source-id" },
        ...backend(),
      });
      facade.merge({ title: "  Peace   Officer\t II  " });
      expect(await facade.value("title")).toBe("Peace Officer II");
      expect(facade.raw("title")).toBe("  Peace   Officer\t II  ");
    },
  );

  it("normalizes labels while preserving narrative, identifiers, explicit null, and omission", async () => {
    const facade = buildFacadeForKind("CivilCase", { source, ...backend() });
    const narrative = "  Quoted  text\n\nSecond paragraph.  ";
    facade.merge({
      id: "court:case  id",
      title: " A   Case ",
      claims_summary: narrative,
      court: null,
    });
    expect(await facade.value("title")).toBe("A Case");
    expect(await facade.value("claims_summary")).toBe(narrative);
    expect(await facade.value("id")).toBe("court:case  id");
    expect(await facade.value("court")).toBeNull();
    const empty = buildFacadeForKind("AgencyPersonnel", {
      source,
      ...backend(),
    });
    expect(await empty.value("title")).toBeUndefined();
  });

  it("normalizes names and addresses through their existing casing resolvers", async () => {
    const person = buildFacadeForKind("Personnel", { source, ...backend() });
    person.merge({ first_name: " MARY   JANE " });
    expect(await person.value("first_name")).toBe("Mary Jane");
    const agency = buildFacadeForKind("Agency", { source, ...backend() });
    agency.merge({ address: " 100   MAIN ST ", city: "  FORT   WORTH " });
    expect(await agency.value("address")).toBe("100 Main St");
    expect(await agency.value("city")).toBe("Fort Worth");
  });
});

describe("schema-derived foreign key nullability", () => {
  it("keeps an omitted optional foreign key undefined", async () => {
    const facade = buildFacadeForKind("Agency", { source, ...backend() });
    expect(await facade.value("parent_federal_agency_id")).toBeUndefined();
  });
  it.each([
    { action: "PUT" as const, clear: false },
    { action: "PUT" as const, clear: true },
    { action: "PATCH" as const, clear: false },
    { action: "PATCH" as const, clear: true },
  ])(
    "$action preserves an omitted parent and clears only explicit null (clear: $clear)",
    async ({ action, clear }) => {
      const current = {
        id: "canon:office",
        name: "Office",
        city: "Washington",
        state: "DC",
        address: "1 Main St",
        zip_code: "20001",
        slug: "office",
        location_path_id: "place",
        latitude: 38.9,
        longitude: -77,
        parent_federal_agency_id: "parent-id",
      };
      const officeBackend = {
        getLocationPathById: async (id: string) => ({
          location_path_id: id,
          level: "place",
        }),
        ...backend(undefined, { Agency: [current] }).backend,
        registerSlug: async () => {},
      };
      const facade = buildFacadeForKind("Agency", {
        source: {
          ...source,
          name: "office",
          commandName: "roster-update",
          action,
          ...(action === "PATCH" ? { selector: { slug: "office" } } : {}),
        },
        current,
        backend: officeBackend,
      });
      const {
        parent_federal_agency_id: _parent,
        id: _id,
        ...ordinaryFields
      } = current;
      facade.merge({
        ...ordinaryFields,
        ...(clear ? { parent_federal_agency_id: null } : {}),
      });
      const mutation = (await facade.toMutation()) as {
        spec: { operations: Array<Record<string, unknown>> };
      };
      expect(
        mutation.spec.operations.filter(
          (op) => op.path === "parent_federal_agency_id",
        ),
      ).toEqual(
        clear
          ? [
              expect.objectContaining({
                action: "set",
                from: "parent-id",
                to: null,
              }),
            ]
          : [],
      );
    },
  );
  it("still rejects a missing required foreign key", async () => {
    const facade = buildFacadeForKind("AgencyPhoneNumber", {
      source,
      ...backend(),
    });
    await expect(facade.value("agency_id")).rejects.toThrow(
      /source agency_id is missing/,
    );
  });
});

describe("source annotation mutation contributions", () => {
  it("carries original and effective values even when the database value is unchanged", async () => {
    const options = backend({
      "canon:assignment": {
        id: "canon:assignment",
        agency_id: "fk:Agency:a",
        personnel_id: "fk:Personnel:p",
        start_date: "2020-01-01",
        end_date: "2021-01-01",
        title: "Officer",
      },
    });
    const facade = buildFacadeForKind("AgencyPersonnel", {
      ...options,
      source: {
        namespace: "provider.a",
        name: "assignment",
        commandName: "run-1",
      },
    });
    facade.merge({
      agency_id: "a",
      personnel_id: "p",
      start_date: "2020-01-01",
      end_date: "2021-01-01",
      title: "Officer",
    });
    facade.recordSourceContribution({ end_date: "2101-01-01" }, [
      {
        field: "end_date",
        value: "2101-01-01",
        replacement_value: "2021-01-01",
        type: "correction",
        message: "Corrected from evidence.",
        source_namespace: "provider.a",
        source_record_id: "assignment",
      },
    ]);
    await facade.toMutation();
    expect(facade.contribution((await facade.resolvedRow()).resolved)).toEqual({
      source_namespace: "provider.a",
      source_record_id: "assignment",
      values: {
        end_date: {
          value: "2101-01-01",
          effective_value: "2021-01-01",
          source_namespace: "provider.a",
          source_record_id: "assignment",
        },
      },
      corrections: [
        expect.objectContaining({
          field: "end_date",
          replacement_value: "2021-01-01",
        }),
      ],
    });
  });
});

describe("unrepresentable reported dates", () => {
  it("keeps original end-date evidence without turning graph input into current employment", async () => {
    const facade = buildFacadeForKind("AgencyPersonnel", {
      ...backend(),
      source: { namespace: "test", name: "assignment", commandName: "run" },
    });
    const values = {
      agency_id: "a",
      personnel_id: "p",
      start_date: "2020-01-01",
      end_date: "not a date",
      title: "Officer",
      labels: [],
    };
    facade.merge(values);
    facade.recordSourceContribution(values, []);
    const { AgencyPersonnelCreate } =
      await import("../../src/cli/import/artifacts/io/AgencyPersonnelCreate.js");
    const mutation = AgencyPersonnelCreate.schema.parse(
      await facade.toMutation(),
    );
    expect(mutation.spec.end_date).toBeNull();
    expect(mutation.spec.data_source_values?.end_date).toMatchObject({
      value: "not a date",
      effective_value: "not a date",
    });
    expect(facade.raw("end_date")).toBe("not a date");
  });

  it("fails for a kind that has no source evidence to report the date under", async () => {
    const facade = buildFacadeForKind("CoverageHomepageWindow", {
      ...backend(),
      source: { namespace: "test", name: "window", commandName: "run" },
    });
    const values = { window_end: "2026-02-30", placement_count: 3 };
    facade.merge(values);
    facade.recordSourceContribution(values, []);
    await expect(facade.toMutation()).rejects.toThrow(
      'CoverageHomepageWindow.window_end for test/window is not a valid date and has no source evidence to report it under: "2026-02-30".',
    );
  });

  it("fails when the record holds no source value for the date", async () => {
    const facade = buildFacadeForKind("AgencyPersonnel", {
      ...backend(),
      source: { namespace: "test", name: "assignment", commandName: "run" },
    });
    facade.merge({
      agency_id: "a",
      personnel_id: "p",
      start_date: "2020-01-01",
      end_date: "not a date",
    });
    await expect(facade.toMutation()).rejects.toThrow(
      'AgencyPersonnel.end_date for test/assignment is not a valid date and has no source evidence to report it under: "not a date".',
    );
  });
});
