import { describe, expect, test } from "vitest";
import {
  DataContext,
  type DataContextOptions,
} from "../../../src/cli/import/artifacts/data-context.js";
import type { DatabaseClient } from "../../../src/cli/database/index.js";
import type { DatabaseLocationPathRow as LocationPathRow } from "../../../src/cli/database/location-paths.js";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SourceNameToCanonicalId } from "../../../src/cli/state/source-name-to-canonical-id/SourceNameToCanonicalId.js";
import type { ResolvedPropertyCacheInput } from "../../../src/cli/state/resolved-property/index.js";
import { resolveSourceNameToCanonicalIdPath } from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import { INTAKE_API_VERSION } from "../../../src/shared/io/import-types.js";
import { countDatabaseMutations } from "../../../src/cli/import/artifacts/io/DatabaseMutationCounts.js";
import {
  createSourceNameToCanonicalIdLedger,
  type LedgerEntityKind,
  type SourceNameToCanonicalIdLedger,
  type SourceNameToCanonicalIds,
} from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import { fakeSourceNameLedger } from "../../cli/state/fake-source-name-ledger.js";
import { EmptyDatabaseClient } from "../../cli/database/empty-database-client.js";
import type { ServiceClients } from "../../../src/shared/services/index.js";
import { unusedServiceClients } from "../../shared/services/harness.js";

// Serves the lazy reads a facade issues: current rows
// (`select * from <table> where id = any($1)`), so a facade sees an existing
// database row and emits an update, and location paths by
// `path`/`location_path_id` or aliases by `alias_path`.
class CurrentRowClient extends EmptyDatabaseClient {
  private readonly locationPaths: LocationPathRow[];
  private readonly aliases: { alias_path: string; location_path_id: string }[];
  constructor(
    private readonly rowsByTable: Record<
      string,
      Record<string, unknown>[]
    > = {},
    locations: {
      locationPaths?: LocationPathRow[];
      aliases?: { alias_path: string; location_path_id: string }[];
    } = {},
  ) {
    super();
    this.locationPaths = locations.locationPaths ?? [];
    this.aliases = locations.aliases ?? [];
  }
  async query(
    text = "",
    values: readonly unknown[] = [],
  ): Promise<{ rows: Record<string, unknown>[] }> {
    const rowByColumn = /select \* from (\S+) where \S+ = any\(\$(\d+)\)/.exec(
      text,
    );
    if (rowByColumn !== null) {
      const ids =
        (values[Number(rowByColumn[2]) - 1] as string[] | undefined) ?? [];
      return {
        rows: (this.rowsByTable[rowByColumn[1]] ?? []).filter((row) =>
          ids.includes(String(row.id)),
        ),
      };
    }
    if (/ limit 1$/.test(text)) {
      throw new Error(`ID assignment queried the database: ${text}`);
    }
    if (/join public\.location_path_geometry\b/i.test(text)) {
      return {
        rows: this.locationPaths.filter(
          (locationPath) => locationPath.level === "place",
        ),
      };
    }
    if (/from public\.location_path\b/.test(text)) {
      const column = /where location_path_id = \$1/.test(text)
        ? "location_path_id"
        : "path";
      return {
        rows: this.locationPaths.filter(
          (locationPath) => locationPath[column] === values[0],
        ),
      };
    }
    if (/from public\.location_path_alias where alias_path = \$1/.test(text)) {
      return { rows: this.aliases.filter((a) => a.alias_path === values[0]) };
    }
    return { rows: [] };
  }
}

const locationPaths: LocationPathRow[] = [
  {
    location_path_id: "mn-location-path-id",
    path: "/mn/",
    level: "state",
    resolution_class: "primary",
    display_name: "Minnesota",
    parent_location_path_id: null,
    centroid: null,
    bbox: null,
  },
  {
    location_path_id: "ramsey-county-location-path-id",
    path: "/mn/ramsey-county/",
    level: "administrative_area",
    resolution_class: "primary",
    display_name: "Ramsey County",
    parent_location_path_id: "mn-location-path-id",
    centroid: null,
    bbox: null,
  },
  {
    location_path_id: "saint-paul-location-path-id",
    path: "/mn/ramsey-county/saint-paul/",
    level: "place",
    resolution_class: "primary",
    display_name: "Saint Paul",
    parent_location_path_id: "ramsey-county-location-path-id",
    centroid: null,
    bbox: null,
  },
];

const txLocationPath: LocationPathRow = {
  location_path_id: "tx-location-path-id",
  path: "/tx/",
  level: "state",
  resolution_class: "primary",
  display_name: "Texas",
  parent_location_path_id: null,
  centroid: null,
  bbox: null,
};

function licensingSourceNameToCanonicalIds(
  licensingAuthorities: SourceNameToCanonicalIds["licensingAuthorities"],
): SourceNameToCanonicalIds {
  return {
    agencies: {},
    personnel: {},
    agencyPersonnel: {},
    locationPaths: {},
    licensingAuthorities,
  };
}

function licensingContext(ledger: SourceNameToCanonicalIdLedger): DataContext {
  return new DataContext({
    // The client serves "/tx/" for the lazy resolve-or-fail path lookup.
    client: new CurrentRowClient({}, { locationPaths: [txLocationPath] }),
    commandName: "command-name",
    ledger,
  });
}

describe("DataContext", () => {
  function agencyFacadeContext(options?: {
    client?: DatabaseClient;
    databaseAgencies?: Record<string, unknown>[];
    resolveAddress?: (input: unknown) => Promise<unknown>;
    databaseLocationPaths?: LocationPathRow[];
  }): DataContext {
    return new DataContext({
      client:
        options?.client ??
        new CurrentRowClient(
          options?.databaseAgencies === undefined
            ? {}
            : { "public.agency": options.databaseAgencies },
          { locationPaths: options?.databaseLocationPaths ?? locationPaths },
        ),
      commandName: "command-name",
      ledger: fakeSourceNameLedger({
        agencies: {
          "mn-state-patrol": { canonicalId: "agency-canonical-id" },
        },
        personnel: {},
        agencyPersonnel: {},
        locationPaths: {},
      }),
      ...(options?.resolveAddress === undefined
        ? {}
        : {
            resolveAddress:
              options.resolveAddress as DataContextOptions["resolveAddress"],
          }),
    });
  }

  const resolvedAgencySpec = {
    parent_federal_agency_id: null,
    name: "Minnesota State Patrol",
    city: "Saint Paul",
    state: "MN",
    address: "444 Cedar Street",
    zip_code: "55101",
    contact_name: null,
    contact_email: null,
    slug: "minnesota-state-patrol",
    location_path_id: "saint-paul-location-path-id",
    latitude: 44.955097,
    longitude: -93.102211,
  };

  test("AgencyFacade emits AgencyCreate when no current database row exists", async () => {
    const context = agencyFacadeContext();
    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge(resolvedAgencySpec);

    expect(await agency.toMutation()).toMatchObject({
      kind: "AgencyCreate",
      metadata: {
        namespace: "com/site/my/mnitservices/post-license-search",
        name: "agency-canonical-id",
      },
      spec: {
        id: "agency-canonical-id",
        name: "Minnesota State Patrol",
        slug: "minnesota-state-patrol",
        location_path_id: "saint-paul-location-path-id",
        latitude: 44.955097,
        longitude: -93.102211,
      },
    });
  });

  // artifacts-database-import: the slug check queries each slug-bearing
  // table once, however many new records of it a command has.
  test("checks slugs with one query for each table when a command creates agencies and personnel", async () => {
    const slugReads: string[] = [];
    class CountingClient extends CurrentRowClient {
      async query(
        text = "",
        values: readonly unknown[] = [],
      ): Promise<{ rows: Record<string, unknown>[] }> {
        const table = /from (public\.\w+) where slug = any/i.exec(text)?.[1];
        if (table !== undefined) slugReads.push(table);
        return super.query(text, values);
      }
    }
    const context = new DataContext({
      client: new CountingClient({}, { locationPaths }),
      commandName: "command-name",
      ledger: fakeSourceNameLedger({
        agencies: {
          "mn-state-patrol": { canonicalId: "agency-canonical-id" },
          "mn-other": { canonicalId: "agency-canonical-id-2" },
        },
        personnel: {
          "1000001": { canonicalId: "officer-1" },
          "1000002": { canonicalId: "officer-2" },
        },
        agencyPersonnel: {},
        locationPaths: {},
      }),
    });
    const namespace = "com/site/my/mnitservices/post-license-search";
    context
      .facadeFromSource("Agency", {
        apiVersion: INTAKE_API_VERSION,
        namespace,
        name: "mn-state-patrol",
      })
      .merge(resolvedAgencySpec);
    context
      .facadeFromSource("Agency", {
        apiVersion: INTAKE_API_VERSION,
        namespace,
        name: "mn-other",
      })
      .merge({
        ...resolvedAgencySpec,
        name: "Other Patrol",
        slug: "other-patrol",
      });
    for (const [name, firstName] of [
      ["1000001", "Ada"],
      ["1000002", "Bela"],
    ] as const)
      context.facadeFromSource("Personnel", {
        apiVersion: INTAKE_API_VERSION,
        namespace,
        name,
        spec: { first_name: firstName, last_name: "Officer" },
      });

    await context.toDatabaseMutations({
      namespace,
      name: "command-name",
      sourceArtifactsName: "source-artifacts-name",
    });

    expect(slugReads.sort()).toEqual(["public.agency", "public.personnel"]);
  });

  test("AgencyFacade fails loud at the toMutation boundary when a required address component has no source or cached value", async () => {
    // The model may hold a partial spec; completeness is enforced only at the
    // read/write/toMutation boundary. A new agency with no city/address/zip and
    // no correction in the property cache cannot resolve its required columns, so
    // toMutation fails loud (resolve-or-fail, ADR 0006/0015).
    const context = agencyFacadeContext();
    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({ name: "Minnesota State Patrol", state: "MN" });

    await expect(agency.toMutation()).rejects.toThrow(
      /Cannot resolve Agency\.city for source com\/site\/my\/mnitservices\/post-license-search\/mn-state-patrol/,
    );
  });

  test.each([
    ["Example Co. Sheriff's Office", "Example County Sheriff's Office"],
    ["Example Co. Sheriffs Office", "Example County Sheriffs Office"],
    ["Example Police Dept.", "Example Police Department"],
    ["Example Dept. Police Dept.", "Example Department Police Department"],
  ])(
    "expands the imported agency name %s while preserving its canonical identity and slug",
    async (sourceName, expandedName) => {
      const stored = {
        id: "agency-canonical-id",
        ...resolvedAgencySpec,
        name: sourceName,
        slug: "example-co-sheriffs-office",
      };
      const context = agencyFacadeContext({ databaseAgencies: [stored] });
      const agency = context.facadeFromSource("Agency", {
        apiVersion: INTAKE_API_VERSION,
        namespace: "com/site/my/mnitservices/post-license-search",
        name: "mn-state-patrol",
      });
      agency.merge({ ...resolvedAgencySpec, name: stored.name });
      expect(await agency.value("id")).toBe(stored.id);
      expect(await agency.value("slug")).toBe(stored.slug);
      const mutation = await agency.toMutation();
      expect(mutation.kind).toBe("AgencyUpdate");
      const operations = mutation.spec.operations;
      if (!Array.isArray(operations)) throw Error("Expected update operations");
      expect(operations.filter((op) => op.action === "set")).toMatchObject([
        {
          action: "set",
          path: "name",
          from: stored.name,
          to: expandedName,
        },
      ]);
    },
  );

  test("AgencyCreate rejects a spec missing a required field", async () => {
    const context = agencyFacadeContext();
    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    // Every resolvable field is present, but the required `name` is absent. Its
    // title-case resolver carries no unresolved policy, so it fails loud when the
    // source value is missing (before the envelope is even assembled).
    const { name: _name, ...withoutName } = resolvedAgencySpec;
    agency.merge(withoutName);

    await expect(agency.toMutation()).rejects.toThrow(
      /Cannot resolve Agency\.name/,
    );
  });

  test("AgencyFacade emits AgencyUpdate with checks and from-to sets when current row exists", async () => {
    const context = agencyFacadeContext({
      databaseAgencies: [{ id: "agency-canonical-id", ...resolvedAgencySpec }],
    });
    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({
      ...resolvedAgencySpec,
      contact_email: "chief@example.org",
      slug: "msp",
    });

    expect(await agency.toMutation()).toMatchObject({
      kind: "AgencyUpdate",
      metadata: {
        namespace: "com/site/my/mnitservices/post-license-search",
        name: "agency-canonical-id",
      },
      spec: {
        operations: expect.arrayContaining([
          expect.objectContaining({
            action: "check",
            path: "name",
            value: "Minnesota State Patrol",
          }),
          expect.objectContaining({
            action: "set",
            path: "contact_email",
            from: null,
            to: "chief@example.org",
          }),
        ]),
      },
    });
  });

  test("emits a from-value-to-null set when the source nulls an optional field", async () => {
    // The source-config contract (ADR 0019): emitting `null` deliberately sets a
    // column null, distinct from omitting the field. An existing contact_name is
    // driven to null in the update.
    const context = agencyFacadeContext({
      databaseAgencies: [
        {
          id: "agency-canonical-id",
          ...resolvedAgencySpec,
          contact_name: "Jane Chief",
        },
      ],
    });
    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({ ...resolvedAgencySpec, contact_name: null });

    expect(await agency.toMutation()).toMatchObject({
      kind: "AgencyUpdate",
      spec: {
        operations: expect.arrayContaining([
          expect.objectContaining({
            action: "set",
            path: "contact_name",
            from: "Jane Chief",
            to: null,
          }),
        ]),
      },
    });
  });

  test("returns the same facade for the same source identity", () => {
    const context = new DataContext({
      client: new CurrentRowClient({}, { locationPaths }),
    });

    const first = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    first.merge({ name: "Minnesota State Patrol" });

    const second = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });

    expect(second).toBe(first);
    expect(second.raw("name")).toBe("Minnesota State Patrol");
  });

  test("creates agency facade with canonical ID from source mapping and collects create mutation", async () => {
    const context = new DataContext({
      client: new CurrentRowClient({}, { locationPaths }),
      commandName: "command-name",
      ledger: fakeSourceNameLedger({
        agencies: {
          "mn-state-patrol": { canonicalId: "agency-canonical-id" },
        },
        personnel: {},
        agencyPersonnel: {},
        locationPaths: {},
      }),
    });

    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({
      name: "Minnesota State Patrol",
      city: "Saint Paul",
      state: "MN",
      address: "444 Cedar Street",
      zip_code: "55101",
      contact_name: null,
      contact_email: null,
      slug: "minnesota-state-patrol",
      location_path_id: "saint-paul-location-path-id",
      latitude: 44.955097,
      longitude: -93.102211,
    });

    expect(await context.toMutations()).toMatchObject([
      {
        kind: "AgencyCreate",
        metadata: {
          namespace: "com/site/my/mnitservices/post-license-search",
          name: "agency-canonical-id",
        },
        spec: { id: "agency-canonical-id" },
      },
    ]);
  });

  test("collects touched facades into a DatabaseMutations envelope", async () => {
    const context = new DataContext({
      client: new CurrentRowClient({}, { locationPaths }),
      commandName: "command-name",
      ledger: fakeSourceNameLedger({
        agencies: {
          "mn-state-patrol": { canonicalId: "agency-canonical-id" },
        },
        personnel: {},
        agencyPersonnel: {},
        locationPaths: {},
      }),
    });

    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({
      name: "Minnesota State Patrol",
      city: "Saint Paul",
      state: "MN",
      address: "444 Cedar Street",
      zip_code: "55101",
      contact_name: null,
      contact_email: null,
      slug: "minnesota-state-patrol",
      location_path_id: "saint-paul-location-path-id",
      latitude: 44.955097,
      longitude: -93.102211,
    });

    expect(
      await context.toDatabaseMutations({
        namespace: "com/site/my/mnitservices/post-license-search",
        name: "command-name",
        sourceArtifactsName: "source-artifacts-name",
      }),
    ).toMatchObject({
      kind: "DatabaseMutations",
      metadata: {
        namespace: "com/site/my/mnitservices/post-license-search",
        name: "command-name",
        sourceArtifactsName: "source-artifacts-name",
      },
      spec: {
        mutations: [
          {
            kind: "AgencyCreate",
            name: "agency-canonical-id",
            spec: { id: "agency-canonical-id" },
          },
        ],
      },
    });
  });

  test("records missing source evidence even when the existing location values match", async () => {
    const existingLocationPath = locationPaths[0]!;
    const context = new DataContext({
      client: new EmptyDatabaseClient(),
      commandName: "command-name",
      ledger: fakeSourceNameLedger({
        agencies: {},
        personnel: {},
        agencyPersonnel: {},
        locationPaths: {
          [existingLocationPath.path]: {
            canonicalId: existingLocationPath.location_path_id,
          },
        },
        licensingAuthorities: {},
        licenses: {},
        licenseActions: {},
      }),
    });
    // Missing provenance is a real row change even when the source values match.
    context.facadeFromSource("LocationPath", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: existingLocationPath.path,
      current: {
        location_path_id: existingLocationPath.location_path_id,
        path: existingLocationPath.path,
        level: existingLocationPath.level,
        display_name: existingLocationPath.display_name,
        parent_location_path_id: existingLocationPath.parent_location_path_id,
      },
      spec: {
        path: existingLocationPath.path,
        level: existingLocationPath.level,
        display_name: existingLocationPath.display_name,
        parent_location_path_id: existingLocationPath.parent_location_path_id,
      },
    });

    expect(
      await context.toDatabaseMutations({
        namespace: "com/site/my/mnitservices/post-license-search",
        name: "command-name",
      }),
    ).toMatchObject({
      spec: {
        mutations: [
          expect.objectContaining({
            kind: "LocationPathUpdate",
            spec: expect.objectContaining({
              operations: expect.arrayContaining([
                expect.objectContaining({
                  action: "set",
                  path: "data_source_values",
                }),
              ]),
            }),
          }),
        ],
      },
    });
  });

  test("creates agency facade with current database row and collects update mutation", async () => {
    const context = agencyFacadeContext({
      databaseAgencies: [{ id: "agency-canonical-id", ...resolvedAgencySpec }],
    });

    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({
      ...resolvedAgencySpec,
      contact_email: "chief@example.org",
      slug: "msp",
    });

    expect(await context.toMutations()).toMatchObject([
      {
        kind: "AgencyUpdate",
        metadata: {
          namespace: "com/site/my/mnitservices/post-license-search",
          name: "agency-canonical-id",
        },
        spec: {
          operations: expect.arrayContaining([
            expect.objectContaining({ action: "check", path: "name" }),
            expect.objectContaining({
              action: "set",
              path: "contact_email",
              from: null,
              to: "chief@example.org",
            }),
          ]),
        },
      },
    ]);
  });

  test("toDatabaseMutations drops an AgencyUpdate whose operations are all checks", async () => {
    // A merge that matches the current database row in every field yields an
    // update whose operations are all `check`: it mutates nothing, so it is not
    // a mutation and must not reach the emitted plan (ADR 0011/0014). The facade
    // still produces it (visible via toMutations); toDatabaseMutations is where
    // it is filtered out, so a re-import of an unchanged row yields an empty plan.
    const context = agencyFacadeContext({
      databaseAgencies: [{ id: "agency-canonical-id", ...resolvedAgencySpec }],
    });

    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({ ...resolvedAgencySpec });

    // Unfiltered facade output still contains the all-check update...
    expect(await context.toMutations()).toContainEqual(
      expect.objectContaining({ kind: "AgencyUpdate" }),
    );

    // ...but the emitted plan drops it, leaving an empty (no-op) plan.
    const envelope = await context.toDatabaseMutations({
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "command-name",
    });
    expect(envelope.spec.mutations).not.toContainEqual(
      expect.objectContaining({ kind: "AgencyUpdate" }),
    );
    expect(envelope.spec.mutations).toHaveLength(0);
  });

  test("toDatabaseMutations keeps a mixed AgencyUpdate that still has a set, with its sibling checks", async () => {
    const context = agencyFacadeContext({
      databaseAgencies: [{ id: "agency-canonical-id", ...resolvedAgencySpec }],
    });

    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({
      ...resolvedAgencySpec,
      contact_email: "chief@example.org",
      slug: "msp",
    });

    const envelope = await context.toDatabaseMutations({
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "command-name",
    });
    expect(envelope.spec.mutations).toContainEqual(
      expect.objectContaining({
        kind: "AgencyUpdate",
        spec: {
          operations: expect.arrayContaining([
            expect.objectContaining({ action: "check", path: "name" }),
            expect.objectContaining({
              action: "set",
              path: "contact_email",
              from: null,
              to: "chief@example.org",
            }),
          ]),
        },
      }),
    );
  });

  test("AgencyFacade location_path_id composition resolver geocodes then resolves the containing boundary", async () => {
    // The composition resolver (ADR 0016): geocode the address, then
    // point-in-polygon containment against the location hierarchy.
    const context = new DataContext({
      client: new CurrentRowClient({}, { locationPaths }),
      commandName: "command-name",
      ledger: fakeSourceNameLedger({
        agencies: {
          "mn-state-patrol": { canonicalId: "agency-canonical-id" },
        },
        personnel: {},
        agencyPersonnel: {},
        locationPaths: {},
      }),
      resolveAddress: async () => ({
        latitude: 44.955097,
        longitude: -93.102211,
      }),
    });

    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    // No location_path_id supplied — the composition resolver derives it.
    agency.merge({
      name: "Minnesota State Patrol",
      address: "444 Cedar Street",
      city: "Saint Paul",
      state: "MN",
      zip_code: "55101",
    });

    await expect(agency.value("location_path_id")).resolves.toBe(
      "saint-paul-location-path-id",
    );
    await expect(agency.value("latitude")).resolves.toBe(44.955097);
  });

  test("AgencyFacade finds a seeded canonical id, else mints and persists it", async () => {
    const ledger = fakeSourceNameLedger({
      agencies: { seeded: { canonicalId: "seeded-agency-id" } },
      personnel: {},
      agencyPersonnel: {},
      locationPaths: {},
    });
    const context = new DataContext({
      client: new EmptyDatabaseClient(),
      commandName: "command-name",
      ledger,
    });

    const seeded = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "seeded",
    });
    await expect(seeded.value("id")).resolves.toBe("seeded-agency-id");

    const minted = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "new-agency",
    });
    const mintedId = await minted.value("id");
    expect(mintedId).not.toBe("seeded-agency-id");
    expect(mintedId).toMatch(/^[0-9a-z]+$/);
    await expect(
      ledger.read(
        "com/site/my/mnitservices/post-license-search",
        "Agency",
        "new-agency",
      ),
    ).resolves.toBe(mintedId);
  });

  test("AgencyFacade generates a slug from the name when none is supplied", async () => {
    const context = agencyFacadeContext();
    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    const { slug: _slug, ...withoutSlug } = resolvedAgencySpec;
    agency.merge(withoutSlug);

    await expect(agency.value("slug")).resolves.toBe("minnesota-state-patrol");
  });

  test("AgencyFacade fails loud when a required city is missing", async () => {
    // The Verndale case: a source record with no city. `city` is a required,
    // non-null column, so the resolver must fail loud rather than emit a bad row.
    const context = agencyFacadeContext();
    const agency = context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-state-patrol",
    });
    agency.merge({ name: "Verndale Police Dept.", state: "MN" });

    await expect(agency.value("city")).rejects.toThrow(
      /Cannot resolve Agency\.city .*offending value undefined/,
    );
  });

  test("LicensingAuthorityFacade resolves its canonical id from the ledger, minting when absent", async () => {
    const ledger = fakeSourceNameLedger(
      licensingSourceNameToCanonicalIds({
        tcole: { canonicalId: "authority-canonical-id" },
      }),
    );
    const context = licensingContext(ledger);

    // Find: an id already in the SourceNameToCanonicalId ledger is reused.
    const seeded = context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "tcole",
      spec: {
        name: "Texas Commission on Law Enforcement",
        location_path_id: "tx",
      },
    });
    await expect(seeded.value("id")).resolves.toBe("authority-canonical-id");

    // Create: an absent source id mints a stable cuid2 and persists it back to
    // the ledger (find-or-create).
    const minted = context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "unseeded-authority",
      spec: { name: "New Authority", location_path_id: "tx" },
    });
    const mintedId = await minted.value("id");
    expect(mintedId).not.toBe("authority-canonical-id");
    expect(mintedId).toMatch(/^[0-9a-z]+$/);
    await expect(
      ledger.read(
        "gov/texas/tcole",
        "LicensingAuthority",
        "unseeded-authority",
      ),
    ).resolves.toBe(mintedId);
  });

  test("LicensingAuthorityFacade canonical-id resolver mints and durably persists a new id", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "la-ledger-"));
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });
    const context = new DataContext({
      client: new CurrentRowClient({}, { locationPaths: [txLocationPath] }),
      commandName: "command-name",
      // The resolver is the sole owner of LicensingAuthority identity: it mints
      // AND persists, with no earlier minting stage involved.
      ledger,
    });

    const facade = context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "tcole",
      spec: {
        name: "Texas Commission on Law Enforcement",
        location_path_id: "tx",
      },
    });
    const mintedId = await facade.value("id");

    // Persisted to disk by the resolver alone — a fresh accessor returns it.
    const reloaded = createSourceNameToCanonicalIdLedger({ rootDir });
    await expect(
      reloaded.read("gov/texas/tcole", "LicensingAuthority", "tcole"),
    ).resolves.toBe(mintedId);
  });

  test("LicensingAuthorityFacade auto-loads its current DB row and emits an update, not a create", async () => {
    const context = new DataContext({
      // The facade loads its current row lazily; the client serves it.
      client: new CurrentRowClient(
        {
          "public.licensing_authority": [
            {
              id: "authority-canonical-id",
              name: "Texas Commission on Law Enforcement",
              abbreviation: "TCOLE",
              website: "https://www.tcole.texas.gov",
              location_path_id: "tx-location-path-id",
            },
          ],
        },
        { locationPaths: [txLocationPath] },
      ),
      commandName: "command-name",
      ledger: fakeSourceNameLedger(
        licensingSourceNameToCanonicalIds({
          tcole: { canonicalId: "authority-canonical-id" },
        }),
      ),
    });

    const facade = context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "tcole",
      // No input.current — the facade auto-loads it from the database map.
      spec: {
        name: "Texas Commission on Law Enforcement",
        abbreviation: "TCOLE",
        website: "https://tcole.texas.gov",
        location_path_id: "tx",
      },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "LicensingAuthorityUpdate",
      metadata: {
        namespace: "gov/texas/tcole",
        name: "authority-canonical-id",
      },
      spec: {
        operations: [
          { action: "check", path: "name" },
          { action: "check", path: "abbreviation" },
          {
            action: "set",
            path: "website",
            from: "https://www.tcole.texas.gov",
            to: "https://tcole.texas.gov",
          },
          {
            action: "check",
            path: "location_path_id",
            value: "tx-location-path-id",
          },
          { action: "set", path: "data_source_values" },
        ],
      },
    });
  });

  test("LicensingAuthorityFacade.toMutation emits a LicensingAuthorityCreate with the resolved location", async () => {
    const context = licensingContext(
      fakeSourceNameLedger(
        licensingSourceNameToCanonicalIds({
          tcole: { canonicalId: "authority-canonical-id" },
        }),
      ),
    );
    context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "tcole",
      spec: {
        name: "Texas Commission on Law Enforcement",
        abbreviation: "TCOLE",
        website: "https://www.tcole.texas.gov",
        // Namespace-local state value resolved to a canonical location_path.
        location_path_id: "tx",
      },
    });

    const envelope = await context.toDatabaseMutations({
      namespace: "gov/texas/tcole",
      name: "command-name",
    });

    expect(envelope.spec.mutations).toMatchObject([
      {
        kind: "LicensingAuthorityCreate",
        name: "authority-canonical-id",
        spec: {
          id: "authority-canonical-id",
          name: "Texas Commission on Law Enforcement",
          abbreviation: "TCOLE",
          website: "https://www.tcole.texas.gov",
          location_path_id: "tx-location-path-id",
        },
      },
    ]);
    // Facade entities are counted exactly like Agency, from the emitted envelope.
    expect(
      countDatabaseMutations(envelope.spec.mutations).recordsByEntityType
        .LicensingAuthority,
    ).toBe(1);
  });

  test("LicensingAuthorityFacade.toMutation emits a LicensingAuthorityUpdate diff when a current row exists", async () => {
    const context = licensingContext(
      fakeSourceNameLedger(
        licensingSourceNameToCanonicalIds({
          tcole: { canonicalId: "authority-canonical-id" },
        }),
      ),
    );
    const facade = context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "tcole",
      current: {
        id: "authority-canonical-id",
        name: "Texas Commission on Law Enforcement",
        abbreviation: "TCOLE",
        website: "https://www.tcole.texas.gov",
        location_path_id: "tx-location-path-id",
      },
      spec: {
        name: "Texas Commission on Law Enforcement",
        abbreviation: "TCOLE",
        website: "https://tcole.texas.gov",
        location_path_id: "tx",
      },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "LicensingAuthorityUpdate",
      metadata: {
        namespace: "gov/texas/tcole",
        name: "authority-canonical-id",
      },
      spec: {
        operations: [
          { action: "check", path: "name" },
          { action: "check", path: "abbreviation" },
          {
            action: "set",
            path: "website",
            from: "https://www.tcole.texas.gov",
            to: "https://tcole.texas.gov",
          },
          {
            action: "check",
            path: "location_path_id",
            value: "tx-location-path-id",
          },
          { action: "set", path: "data_source_values" },
        ],
      },
    });
  });

  test("LicensingAuthorityFacade location resolver fails resolve-or-fail when the state does not resolve", async () => {
    const context = licensingContext(
      fakeSourceNameLedger(
        licensingSourceNameToCanonicalIds({
          other: { canonicalId: "authority-canonical-id" },
        }),
      ),
    );
    const facade = context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "other",
      spec: { name: "Unknown Authority", location_path_id: "zz" },
    });

    await expect(facade.toMutation()).rejects.toThrow(
      /references LocationPath "\/zz\/", which does not exist in namespace gov\/texas\/tcole/,
    );
  });

  function licenseClusterContext(options?: {
    licenseActions?: SourceNameToCanonicalIds["licenseActions"];
    databaseAuthorityLicenses?: Record<string, unknown>[];
    databaseLicenses?: Record<string, unknown>[];
    databaseLicenseActions?: Record<string, unknown>[];
    ledger?: SourceNameToCanonicalIdLedger;
    mapped?: ReadonlyArray<readonly [LedgerEntityKind, string, string]>;
  }): DataContext {
    return new DataContext({
      client: new CurrentRowClient(
        {
          "public.authority_license": options?.databaseAuthorityLicenses ?? [],
          "public.license": options?.databaseLicenses ?? [],
          "public.license_action": options?.databaseLicenseActions ?? [],
        },
        { locationPaths: [txLocationPath] },
      ),
      commandName: "command-name",
      ledger:
        options?.ledger ??
        fakeSourceNameLedger(
          {
            agencies: {},
            personnel: { "1000038": { canonicalId: "personnel-canonical-id" } },
            agencyPersonnel: {},
            locationPaths: {},
            licensingAuthorities: {
              tcole: { canonicalId: "authority-canonical-id" },
            },
            licenseActions: options?.licenseActions ?? {},
          },
          options?.mapped,
        ),
    });
  }

  // Root intake's mapping entries that give the AuthorityLicense and License
  // known ids, keeping the downstream assertions deterministic.
  const mappedAuthorityLicense = [
    "AuthorityLicense",
    "AuthorityLicense\nlicensing_authority_id=authority-canonical-id\nname=Peace Officer",
    "authority-license-canonical-id",
  ] as const;
  const mappedLicense = [
    "License",
    "License\npersonnel_id=personnel-canonical-id\nauthority_license_id=authority-license-canonical-id",
    "license-canonical-id",
  ] as const;
  const seededAuthorityLicense = {
    id: "authority-license-canonical-id",
    licensing_authority_id: "authority-canonical-id",
    name: "Peace Officer",
  };

  function registerLicenseCluster(context: DataContext): void {
    // Dependency order (ADR 0016 #9): the referenced Personnel, LicensingAuthority
    // and AuthorityLicense facades are registered before the License that finds
    // them, and the License before the LicenseAction that finds it.
    context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038",
      spec: { first_name: "Marc", last_name: "Denney" },
    });
    context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "tcole",
      spec: {
        name: "Texas Commission on Law Enforcement",
        location_path_id: "tx",
      },
    });
    context.facadeFromSource("AuthorityLicense", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "tcole|Peace Officer",
      spec: { licensing_authority_id: "tcole", name: "Peace Officer" },
    });
    context.facadeFromSource("License", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038|Peace Officer",
      spec: {
        personnel_id: "1000038",
        authority_license_id: "tcole|Peace Officer",
        status: null,
        first_awarded: "1994-06-16",
      },
    });
  }

  test("license and authority-type foreign keys survive reset together", async () => {
    const rootDir = await mkdtemp(
      path.join(os.tmpdir(), "license-cluster-reset-"),
    );
    const resolve = async () => {
      const context = licenseClusterContext({
        ledger: createSourceNameToCanonicalIdLedger({ rootDir }),
      });
      registerLicenseCluster(context);
      const source = {
        apiVersion: INTAKE_API_VERSION,
        namespace: "gov/texas/tcole",
      } as const;
      const type = context.facadeFromSource("AuthorityLicense", {
        ...source,
        name: "tcole|Peace Officer",
      });
      const license = context.facadeFromSource("License", {
        ...source,
        name: "1000038|Peace Officer",
      });
      return {
        typeId: await type.value("id"),
        mutation: await license.toMutation(),
      };
    };
    const before = await resolve();
    const after = await resolve();
    expect(after.typeId).toBe(before.typeId);
    expect(after.mutation).toEqual(before.mutation);
    expect(after.mutation).toMatchObject({
      kind: "LicenseCreate",
      spec: { authority_license_id: before.typeId },
    });
  });

  test("LicenseFacade emits a LicenseCreate resolving its officer and authority foreign keys", async () => {
    // The authority_license is mapped (its id is known); the license is not, so
    // its id is a freshly minted cuid and it emits a Create.
    const context = licenseClusterContext({
      databaseAuthorityLicenses: [seededAuthorityLicense],
      mapped: [mappedAuthorityLicense],
    });
    registerLicenseCluster(context);
    const facade = context.facadeFromSource("License", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038|Peace Officer",
    });

    const mintedId = String(await facade.value("id"));
    expect(mintedId).toMatch(/^[a-z0-9]{20,}$/); // a freshly minted cuid, not a source key
    expect(await facade.toMutation()).toMatchObject({
      kind: "LicenseCreate",
      metadata: { namespace: "gov/texas/tcole", name: mintedId },
      spec: {
        id: mintedId,
        personnel_id: "personnel-canonical-id",
        authority_license_id: "authority-license-canonical-id",
        status: null,
        first_awarded: "1994-06-16",
      },
    });
  });

  test("LicenseFacade emits a LicenseUpdate diff when a current DB row exists", async () => {
    // Both are mapped and exist: the license's mapped id reads its row and it
    // emits an Update diff.
    const context = licenseClusterContext({
      mapped: [mappedAuthorityLicense, mappedLicense],
      databaseAuthorityLicenses: [seededAuthorityLicense],
      databaseLicenses: [
        {
          id: "license-canonical-id",
          personnel_id: "personnel-canonical-id",
          authority_license_id: "authority-license-canonical-id",
          status: null,
          first_awarded: "1990-01-01",
        },
      ],
    });
    registerLicenseCluster(context);
    const facade = context.facadeFromSource("License", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038|Peace Officer",
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "LicenseUpdate",
      metadata: {
        namespace: "gov/texas/tcole",
        name: "license-canonical-id",
      },
      spec: {
        operations: [
          {
            action: "check",
            path: "personnel_id",
            value: "personnel-canonical-id",
          },
          { action: "check", path: "status" },
          {
            action: "set",
            path: "first_awarded",
            from: "1990-01-01",
            to: "1994-06-16",
          },
          {
            action: "check",
            path: "authority_license_id",
            value: "authority-license-canonical-id",
          },
          { action: "set", path: "data_source_values" },
        ],
      },
    });
  });

  test("LicenseFacade officer foreign-key find fails fast and loud on a forward reference", async () => {
    const context = licenseClusterContext();
    // Register the authority but NOT the referenced Personnel facade, and
    // reference a personnel that is in neither the run nor the ledger, so the
    // whole resolution chain misses and fails loud.
    context.facadeFromSource("LicensingAuthority", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "tcole",
      spec: {
        name: "Texas Commission on Law Enforcement",
        location_path_id: "tx",
      },
    });
    const facade = context.facadeFromSource("License", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "9999999|Peace Officer",
      spec: {
        personnel_id: "9999999",
        authority_license_id: "tcole|Peace Officer",
        status: null,
        first_awarded: "1994-06-16",
      },
    });

    await expect(facade.toMutation()).rejects.toThrow(
      /references Personnel "9999999", which does not exist in namespace/,
    );
  });

  test("LicenseFacade business-key identity mints a fresh cuid for an unseen holding", async () => {
    // Nothing seeded, so the (personnel_id, authority_license_id) business key
    // resolves to a freshly minted cuid — not the source key — and emits a Create.
    const context = licenseClusterContext({
      databaseAuthorityLicenses: [seededAuthorityLicense],
    });
    registerLicenseCluster(context);
    const facade = context.facadeFromSource("License", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038|Peace Officer",
    });

    const mintedId = String(await facade.value("id"));
    expect(mintedId).toMatch(/^[a-z0-9]{20,}$/);
    expect(mintedId).not.toBe("1000038|Peace Officer");
    expect(await facade.toMutation()).toMatchObject({ kind: "LicenseCreate" });
  });

  test("LicenseActionFacade emits a LicenseActionCreate resolving its license foreign key", async () => {
    // Map the license to a known id that the LicenseAction's license_id
    // foreign key resolves to.
    const context = licenseClusterContext({
      mapped: [mappedAuthorityLicense, mappedLicense],
      databaseAuthorityLicenses: [seededAuthorityLicense],
      databaseLicenses: [
        {
          id: "license-canonical-id",
          personnel_id: "personnel-canonical-id",
          authority_license_id: "authority-license-canonical-id",
          status: null,
          first_awarded: "1994-06-16",
        },
      ],
      licenseActions: {
        "1000038|Peace Officer|Issued|1994-06-16": {
          canonicalId: "license-action-canonical-id",
        },
      },
    });
    registerLicenseCluster(context);
    const facade = context.facadeFromSource("LicenseAction", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038|Peace Officer|Issued|1994-06-16",
      spec: {
        license_id: "1000038|Peace Officer",
        action: "Issued",
        action_date: "1994-06-16",
        status: "Active",
        labels: [],
      },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "LicenseActionCreate",
      metadata: {
        namespace: "gov/texas/tcole",
        name: "license-action-canonical-id",
      },
      spec: {
        id: "license-action-canonical-id",
        license_id: "license-canonical-id",
        action: "Issued",
        action_date: "1994-06-16",
        status: "Active",
      },
    });
  });

  test("LicenseActionFacade license foreign-key find fails fast and loud on a forward reference", async () => {
    const context = licenseClusterContext({
      licenseActions: {
        "1000038|Peace Officer|Issued|1994-06-16": {
          canonicalId: "license-action-canonical-id",
        },
      },
    });
    // The referenced License facade is never registered.
    const facade = context.facadeFromSource("LicenseAction", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038|Peace Officer|Issued|1994-06-16",
      spec: {
        license_id: "1000038|Peace Officer",
        action: "Issued",
        action_date: "1994-06-16",
        status: "Active",
        labels: [],
      },
    });

    await expect(facade.toMutation()).rejects.toThrow(
      /references License "1000038\|Peace Officer", which does not exist in namespace/,
    );
  });
});

describe("PersonnelFacade", () => {
  function emptyPersonnel(): SourceNameToCanonicalIds {
    return {
      agencies: {},
      personnel: {},
      agencyPersonnel: {},
      locationPaths: {},
      licensingAuthorities: {},
      licenses: {},
      licenseActions: {},
    };
  }

  function personnelContext(options?: {
    client?: DatabaseClient;
    personnel?: SourceNameToCanonicalIds["personnel"];
    databaseOfficers?: Record<string, unknown>[];
    ledger?: SourceNameToCanonicalIdLedger;
  }): DataContext {
    return new DataContext({
      client:
        options?.client ??
        (options?.databaseOfficers === undefined
          ? new EmptyDatabaseClient()
          : new CurrentRowClient({
              "public.personnel": options.databaseOfficers,
            })),
      commandName: "command-name",
      ledger:
        options?.ledger ??
        fakeSourceNameLedger({
          ...emptyPersonnel(),
          personnel: options?.personnel ?? {},
        }),
    });
  }

  test("finds a seeded canonical id and emits a PersonnelCreate with a generated slug", async () => {
    const context = personnelContext({
      personnel: { "1000038": { canonicalId: "personnel-canonical-id" } },
    });
    const facade = context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038",
      spec: { first_name: "Marc", last_name: "Denney" },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "PersonnelCreate",
      metadata: {
        namespace: "gov/texas/tcole",
        name: "personnel-canonical-id",
      },
      spec: {
        id: "personnel-canonical-id",
        first_name: "Marc",
        last_name: "Denney",
        slug: "marc-denney-icalid",
      },
    });
  });

  test("mints and durably persists a canonical id when none is seeded (id stability)", async () => {
    const ledger = fakeSourceNameLedger(emptyPersonnel());
    const context = personnelContext({ ledger });
    const facade = context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "new-officer-source",
      spec: { first_name: "New", last_name: "Officer" },
    });

    const mutation = await facade.toMutation();
    const mintedId = (mutation.spec as { id: string }).id;
    expect(mintedId).toMatch(/^[a-z0-9]{20,}$/);
    // value("id") is memoized: the FK-find and toMutation see the same id.
    expect(await facade.value("id")).toBe(mintedId);
    // The mint is durably persisted to the ledger under the source id.
    await expect(
      ledger.read("gov/texas/tcole", "Personnel", "new-officer-source"),
    ).resolves.toBe(mintedId);
  });

  test("coalesces a group's concurrent current-row reads into one query (ADR 0019)", async () => {
    const officerCurrentRowReads: string[] = [];
    const officerSlugReads: string[] = [];
    class CountingClient extends EmptyDatabaseClient {
      async query(
        text = "",
        values: readonly unknown[] = [],
      ): Promise<{ rows: Record<string, unknown>[] }> {
        if (/from public\.personnel where id = any/i.test(text)) {
          officerCurrentRowReads.push(text);
        }
        if (/from public\.personnel where slug = any/i.test(text)) {
          officerSlugReads.push(text);
        }
        return super.query(text, values);
      }
    }
    const context = personnelContext({
      client: new CountingClient(),
      personnel: {
        "1000001": { canonicalId: "officer-1" },
        "1000002": { canonicalId: "officer-2" },
        "1000003": { canonicalId: "officer-3" },
      },
    });
    for (const [name, firstName] of [
      ["1000001", "Ada"],
      ["1000002", "Bela"],
      ["1000003", "Cyra"],
    ] as const) {
      context.facadeFromSource("Personnel", {
        apiVersion: INTAKE_API_VERSION,
        namespace: "gov/texas/tcole",
        name,
        spec: { first_name: firstName, last_name: "Officer" },
      });
    }

    await context.toDatabaseMutations({
      namespace: "gov/texas/tcole",
      name: "command-name",
      sourceArtifactsName: "source-artifacts-name",
    });

    expect(officerCurrentRowReads).toHaveLength(1);
    expect(officerSlugReads).toHaveLength(1);
  });

  test("orders every create before any update (ADR 0020)", async () => {
    const context = personnelContext({
      personnel: {
        "1000001": { canonicalId: "existing-officer" },
        "1000002": { canonicalId: "new-officer" },
      },
      databaseOfficers: [
        {
          id: "existing-officer",
          first_name: "Old",
          last_name: "Name",
          middle_name: null,
          prefix: null,
          suffix: null,
          slug: "old-slug",
        },
      ],
    });
    // Register the update before the create; the emitted order must still put the
    // create first.
    context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000001",
      spec: { first_name: "New", last_name: "Name" },
    });
    context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000002",
      spec: { first_name: "Fresh", last_name: "Officer" },
    });

    const envelope = await context.toDatabaseMutations({
      namespace: "gov/texas/tcole",
      name: "command-name",
      sourceArtifactsName: "source-artifacts-name",
    });

    expect(
      envelope.spec.mutations.map((mutation) =>
        "kind" in mutation ? mutation.kind : mutation.ref.kind,
      ),
    ).toEqual(["PersonnelCreate", "PersonnelUpdate"]);
  });

  test("assigns its own canonical slug instead of accepting a producer slug", async () => {
    const context = personnelContext({
      personnel: { "1000038": { canonicalId: "personnel-canonical-id" } },
    });
    const facade = context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038",
      spec: { first_name: "Marc", last_name: "Denney", slug: "custom-slug" },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "PersonnelCreate",
      spec: { slug: "marc-denney-icalid" },
    });
  });

  test("reuses the existing database row's slug for stability and emits an update", async () => {
    const context = personnelContext({
      personnel: { "1000038": { canonicalId: "personnel-canonical-id" } },
      databaseOfficers: [
        {
          id: "personnel-canonical-id",
          first_name: "Marc",
          last_name: "Denney",
          middle_name: null,
          prefix: null,
          suffix: null,
          slug: "legacy-slug",
        },
      ],
    });
    const facade = context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038",
      // A corrected first name must not change the slug.
      spec: { first_name: "Marcus", last_name: "Denney" },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "PersonnelUpdate",
      spec: {
        operations: expect.arrayContaining([
          expect.objectContaining({
            action: "check",
            path: "slug",
            value: "legacy-slug",
          }),
          expect.objectContaining({
            action: "set",
            path: "first_name",
            from: "Marc",
            to: "Marcus",
          }),
        ]),
      },
    });
  });

  test("slug uniqueness disambiguates against another record planned in the same command", async () => {
    // Two officers with the same name whose canonical ids share the last six
    // alphanumerics collide on the generated base slug (level 1: current command).
    const context = personnelContext({
      personnel: {
        p1: { canonicalId: "officer-aaaaaa" },
        p2: { canonicalId: "deputy-aaaaaa" },
      },
    });
    const first = context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "p1",
      spec: { first_name: "John", last_name: "Doe" },
    });
    const second = context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "p2",
      spec: { first_name: "John", last_name: "Doe" },
    });

    expect(await first.value("slug")).toBe("john-doe-aaaaaa");
    expect(await second.value("slug")).toBe("john-doe-aaaaaa-2");
  });

  test("slug uniqueness disambiguates against a conflicting database row (level 3)", async () => {
    class OfficerSlugClient extends EmptyDatabaseClient {
      async query(
        text = "",
        values: readonly unknown[] = [],
      ): Promise<{ rows: Record<string, unknown>[] }> {
        if (/select \* from public\.personnel where slug = any/i.test(text)) {
          const slugs = (values[0] as string[] | undefined) ?? [];
          if (slugs.includes("marc-denney-icalid")) {
            return {
              rows: [{ id: "someone-else", slug: "marc-denney-icalid" }],
            };
          }
        }
        return { rows: [] };
      }
    }
    const context = personnelContext({
      client: new OfficerSlugClient(),
      personnel: { "1000038": { canonicalId: "personnel-canonical-id" } },
    });
    const facade = context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "gov/texas/tcole",
      name: "1000038",
      spec: { first_name: "Marc", last_name: "Denney" },
    });

    expect(await facade.value("slug")).toBe("marc-denney-icalid-2");
  });
});

describe("AgencyPersonnelFacade", () => {
  function agencyPersonnelContext(options?: {
    agencies?: SourceNameToCanonicalIds["agencies"];
    personnel?: SourceNameToCanonicalIds["personnel"];
    agencyPersonnel?: SourceNameToCanonicalIds["agencyPersonnel"];
    licenses?: SourceNameToCanonicalIds["licenses"];
    databaseAgencyPersonnel?: Record<string, unknown>[];
    databaseAuthorityLicenses?: Record<string, unknown>[];
    databaseLicenses?: Record<string, unknown>[];
    mapped?: ReadonlyArray<readonly [LedgerEntityKind, string, string]>;
  }): DataContext {
    return new DataContext({
      client: new CurrentRowClient({
        "public.agency_personnel": options?.databaseAgencyPersonnel ?? [],
        "public.authority_license": options?.databaseAuthorityLicenses ?? [],
        "public.license": options?.databaseLicenses ?? [],
      }),
      commandName: "command-name",
      ledger: fakeSourceNameLedger(
        {
          agencies: options?.agencies ?? {},
          personnel: options?.personnel ?? {},
          agencyPersonnel: options?.agencyPersonnel ?? {},
          locationPaths: {},
          licensingAuthorities: {
            "mn-post": { canonicalId: "mn-authority-id" },
          },
          licenses: options?.licenses ?? {},
          licenseActions: {},
        },
        options?.mapped,
      ),
    });
  }

  // Register the FK targets (Agency / Personnel / License facades) that an
  // AgencyPersonnel record references, so each FK find (ADR 0016 #4/#9) resolves.
  function registerForeignKeyTargets(context: DataContext): void {
    context.facadeFromSource("Agency", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "agency-source",
    });
    context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "personnel-source",
      spec: { first_name: "Marc", last_name: "Denney" },
    });
    context.facadeFromSource("AuthorityLicense", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "mn-post|Peace Officer",
      spec: { licensing_authority_id: "mn-post", name: "Peace Officer" },
    });
    context.facadeFromSource("License", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "license-source",
      spec: {
        personnel_id: "personnel-source",
        authority_license_id: "mn-post|Peace Officer",
      },
    });
  }

  // Root intake's mapping entries that give the AuthorityLicense and License known ids.
  const foreignKeyMapped = [
    [
      "AuthorityLicense",
      "AuthorityLicense\nlicensing_authority_id=mn-authority-id\nname=Peace Officer",
      "authority-license-id",
    ],
    [
      "License",
      "License\npersonnel_id=personnel-canonical-id\nauthority_license_id=authority-license-id",
      "license-canonical-id",
    ],
  ] as const;
  const foreignKeyAuthorityLicenses = [
    {
      id: "authority-license-id",
      licensing_authority_id: "mn-authority-id",
      name: "Peace Officer",
    },
  ];
  const foreignKeyLicenses = [
    {
      id: "license-canonical-id",
      personnel_id: "personnel-canonical-id",
      authority_license_id: "authority-license-id",
    },
  ];

  const foreignKeyLedger = {
    agencies: { "agency-source": { canonicalId: "agency-canonical-id" } },
    personnel: {
      "personnel-source": { canonicalId: "personnel-canonical-id" },
    },
    agencyPersonnel: {
      "ap-source": { canonicalId: "agency-personnel-canonical-id" },
    },
  };

  test("resolves its agency, personnel, and license foreign keys to canonical ids", async () => {
    const context = agencyPersonnelContext({
      ...foreignKeyLedger,
      mapped: foreignKeyMapped,
      databaseAuthorityLicenses: foreignKeyAuthorityLicenses,
      databaseLicenses: foreignKeyLicenses,
    });
    registerForeignKeyTargets(context);
    const facade = context.facadeFromSource("AgencyPersonnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "ap-source",
      spec: {
        agency_id: "agency-source",
        personnel_id: "personnel-source",
        license_id: "license-source",
        title: "Peace Officer",
        start_date: "2020-01-01",
        end_date: null,
        badge_number: "49112",
        labels: [],
      },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "AgencyPersonnelCreate",
      metadata: {
        namespace: "com/site/my/mnitservices/post-license-search",
        name: "agency-personnel-canonical-id",
      },
      spec: {
        agency_id: "agency-canonical-id",
        personnel_id: "personnel-canonical-id",
        license_id: "license-canonical-id",
        title: "Peace Officer",
        start_date: "2020-01-01",
        end_date: null,
        badge_number: "49112",
        labels: [],
      },
    });
  });

  test("keeps a null license_id null (nullable foreign key)", async () => {
    const context = agencyPersonnelContext(foreignKeyLedger);
    registerForeignKeyTargets(context);
    const facade = context.facadeFromSource("AgencyPersonnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "ap-source",
      spec: {
        agency_id: "agency-source",
        personnel_id: "personnel-source",
        license_id: null,
        title: "Peace Officer",
        start_date: "2020-01-01",
        labels: [],
      },
    });

    expect(await facade.value("license_id")).toBeNull();
    expect(await facade.toMutation()).toMatchObject({
      kind: "AgencyPersonnelCreate",
      spec: { license_id: null },
    });
  });

  test("emits an AgencyPersonnelUpdate diff when a current DB row exists", async () => {
    const context = agencyPersonnelContext({
      ...foreignKeyLedger,
      agencyPersonnel: {
        "ap-source": { canonicalId: "agency-personnel-canonical-id" },
      },
      databaseAuthorityLicenses: foreignKeyAuthorityLicenses,
      databaseLicenses: foreignKeyLicenses,
      databaseAgencyPersonnel: [
        {
          id: "agency-personnel-canonical-id",
          agency_id: "agency-canonical-id",
          personnel_id: "personnel-canonical-id",
          license_id: "license-canonical-id",
          title: "Deputy",
          start_date: "2020-01-01",
          end_date: null,
          badge_number: "49112",
          labels: [],
        },
      ],
    });
    registerForeignKeyTargets(context);
    const facade = context.facadeFromSource("AgencyPersonnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "ap-source",
      canonicalId: "agency-personnel-canonical-id",
      spec: {
        agency_id: "agency-source",
        personnel_id: "personnel-source",
        license_id: "license-source",
        title: "Peace Officer",
        start_date: "2020-01-01",
        end_date: null,
        badge_number: "49112",
        labels: [],
      },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "AgencyPersonnelUpdate",
      spec: {
        operations: expect.arrayContaining([
          expect.objectContaining({
            action: "set",
            path: "title",
            from: "Deputy",
            to: "Peace Officer",
          }),
          expect.objectContaining({
            action: "check",
            path: "agency_id",
            value: "agency-canonical-id",
          }),
        ]),
      },
    });
  });

  test("agency foreign-key find fails fast and loud when the reference resolves nowhere", async () => {
    const context = agencyPersonnelContext(foreignKeyLedger);
    // Register Personnel but NOT the referenced Agency facade, and reference an
    // agency in neither the run nor the ledger, so every chain link misses.
    context.facadeFromSource("Personnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "personnel-source",
      spec: { first_name: "Marc", last_name: "Denney" },
    });
    const facade = context.facadeFromSource("AgencyPersonnel", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/site/my/mnitservices/post-license-search",
      name: "ap-source",
      spec: {
        agency_id: "missing-agency",
        personnel_id: "personnel-source",
        title: "Peace Officer",
        start_date: "2020-01-01",
      },
    });

    await expect(facade.toMutation()).rejects.toThrow(
      /references Agency "missing-agency", which does not exist in namespace/,
    );
  });
});

describe("Census substrate facades", () => {
  function substrateContext(options?: {
    locationPaths?: SourceNameToCanonicalIds["locationPaths"];
  }): DataContext {
    return new DataContext({
      client: new EmptyDatabaseClient(),
      commandName: "command-name",
      ledger: fakeSourceNameLedger({
        agencies: {},
        personnel: {},
        agencyPersonnel: {},
        locationPaths: options?.locationPaths ?? {},
        licensingAuthorities: {},
        licenses: {},
        licenseActions: {},
      }),
    });
  }

  test("LocationPathFacade emits a LocationPathCreate with a null parent at the state root", async () => {
    const context = substrateContext({
      locationPaths: { mn: { canonicalId: "mn-location-path-id" } },
    });
    const facade = context.facadeFromSource("LocationPath", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "census",
      name: "mn",
      spec: {
        path: "/mn/",
        level: "state",
        resolution_class: "primary",
        display_name: "Minnesota",
        parent_location_path_id: null,
      },
    });

    expect(await facade.value("parent_location_path_id")).toBeNull();
    expect(await facade.toMutation()).toMatchObject({
      kind: "LocationPathCreate",
      metadata: { namespace: "census", name: "mn-location-path-id" },
      spec: {
        location_path_id: "mn-location-path-id",
        path: "/mn/",
        level: "state",
        resolution_class: "primary",
        parent_location_path_id: null,
      },
    });
  });

  test("LocationPathFacade resolves parent_location_path_id via a self-FK find of the parent facade", async () => {
    const context = substrateContext({
      locationPaths: {
        mn: { canonicalId: "mn-location-path-id" },
        "ramsey-county": { canonicalId: "ramsey-county-location-path-id" },
      },
    });
    // Dependency order (ADR 0016 #9): the parent is registered before the child.
    context.facadeFromSource("LocationPath", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "census",
      name: "mn",
      spec: {
        path: "/mn/",
        level: "state",
        resolution_class: "primary",
        display_name: "Minnesota",
        parent_location_path_id: null,
      },
    });
    const child = context.facadeFromSource("LocationPath", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "census",
      name: "ramsey-county",
      spec: {
        path: "/mn/ramsey-county/",
        level: "administrative_area",
        resolution_class: "primary",
        display_name: "Ramsey County",
        parent_location_path_id: "mn",
      },
    });

    expect(await child.value("parent_location_path_id")).toBe(
      "mn-location-path-id",
    );
    expect(await child.toMutation()).toMatchObject({
      kind: "LocationPathCreate",
      spec: {
        location_path_id: "ramsey-county-location-path-id",
        parent_location_path_id: "mn-location-path-id",
      },
    });
  });

  test("LocationPathFacade compares the fields of an existing census row", async () => {
    const context = substrateContext({
      locationPaths: { mn: { canonicalId: "mn-location-path-id" } },
    });
    const facade = context.facadeFromSource("LocationPath", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "census",
      name: "mn",
      current: { location_path_id: "mn-location-path-id", path: "/mn/" },
      spec: {
        path: "/mn/",
        level: "state",
        resolution_class: "primary",
        display_name: "Minnesota",
        parent_location_path_id: null,
      },
    });

    expect(await facade.toMutation()).toMatchObject({
      kind: "LocationPathUpdate",
      metadata: { namespace: "census", name: "mn-location-path-id" },
      spec: {
        operations: expect.arrayContaining([
          expect.objectContaining({
            action: "set",
            path: "display_name",
            to: "Minnesota",
          }),
        ]),
      },
    });
  });

  describe("a later Census edition that renames a place or moves its parent", () => {
    const rows: Record<string, Record<string, unknown>> = {
      state: {
        location_path_id: "sd-id",
        path: "/sd/",
        level: "state",
        display_name: "South Dakota",
        parent_location_path_id: null,
      },
      turner: {
        location_path_id: "turner-id",
        path: "/sd/turner-county/",
        level: "administrative_area",
        display_name: "Turner County",
        parent_location_path_id: "sd-id",
      },
      clay: {
        location_path_id: "clay-id",
        path: "/sd/clay-county/",
        level: "administrative_area",
        display_name: "Clay County",
        parent_location_path_id: "sd-id",
      },
      irene: {
        location_path_id: "irene-id",
        path: "/sd/turner-county/irene/",
        level: "place",
        display_name: "Irene",
        parent_location_path_id: "turner-id",
        segment: "irene",
        resolution_class: "primary",
      },
    };

    class LocationClient extends EmptyDatabaseClient {
      constructor(private readonly stored: Record<string, unknown>[]) {
        super();
      }
      async query(text = "", values: readonly unknown[] = []) {
        if (!/from public\.location_path where location_path_id/.test(text))
          return { rows: [] };
        const ids = values.flat();
        return {
          rows: this.stored.filter((row) => ids.includes(row.location_path_id)),
        };
      }
    }

    function edition(options: {
      displayName: string;
      parent: "turner" | "clay";
      aliasParent?: "turner" | "clay";
      stored?: Record<string, unknown>[];
      cache?: Map<string, unknown>;
    }) {
      const cache = options.cache ?? new Map<string, unknown>();
      const key = (input: ResolvedPropertyCacheInput) =>
        JSON.stringify([
          input.subject,
          input.targetProperty,
          input.inputFingerprint,
        ]);
      const context = new DataContext({
        client: new LocationClient(options.stored ?? Object.values(rows)),
        commandName: "command-name",
        ledger: fakeSourceNameLedger({
          agencies: {},
          personnel: {},
          agencyPersonnel: {},
          locationPaths: Object.fromEntries(
            Object.entries(rows).map(([name, row]) => [
              name,
              { canonicalId: String(row.location_path_id) },
            ]),
          ),
        }),
        resolvedPropertyStore: {
          read: async (input) => cache.get(key(input)),
          write: async (input) => {
            cache.set(key(input), input.value);
          },
        },
      });
      const add = (kind: string, name: string, spec: object) =>
        context.facadeFromSource(kind as "LocationPath", {
          apiVersion: INTAKE_API_VERSION,
          namespace: "census",
          name,
          spec: spec as Record<string, unknown>,
        });
      add("LocationPath", "state", {
        path: "/sd/",
        level: "state",
        resolution_class: "primary",
        display_name: "South Dakota",
        parent_location_path_id: null,
      });
      for (const [name, label] of [
        ["turner", "Turner County"],
        ["clay", "Clay County"],
      ] as const)
        add("LocationPath", name, {
          level: "administrative_area",
          resolution_class: "primary",
          display_name: label,
          parent_location_path_id: "state",
        });
      const place = add("LocationPath", "irene", {
        level: "place",
        resolution_class: "primary",
        display_name: options.displayName,
        parent_location_path_id: options.parent,
      });
      if (options.aliasParent !== undefined)
        add("LocationPathAlias", `irene:${options.aliasParent}`, {
          location_path_id: "irene",
          parent_location_path_id: options.aliasParent,
        });
      return { context, place, cache };
    }

    async function values(facade: ReturnType<typeof edition>["place"]) {
      const { resolved } = await facade.resolvedRow();
      return [
        resolved.path,
        resolved.segment,
        resolved.parent_location_path_id,
        resolved.display_name,
      ];
    }

    test("keeps the path when the name changes and stores the new name", async () => {
      const { place } = edition({ displayName: "I-Rene", parent: "turner" });
      expect(await values(place)).toEqual([
        "/sd/turner-county/irene/",
        "irene",
        "turner-id",
        "I-Rene",
      ]);
    });

    test("keeps the path and its parent when the main county changes", async () => {
      const { place } = edition({ displayName: "Irene", parent: "clay" });
      expect(await values(place)).toEqual([
        "/sd/turner-county/irene/",
        "irene",
        "turner-id",
        "Irene",
      ]);
    });

    test("does not take a path the cache derived before the place was established", async () => {
      const first = edition({
        displayName: "Irene",
        parent: "clay",
        stored: [],
      });
      expect(await values(first.place)).toEqual([
        "/sd/clay-county/irene/",
        "irene",
        "clay-id",
        "Irene",
      ]);
      const { place } = edition({
        displayName: "Irene",
        parent: "clay",
        cache: first.cache,
      });
      expect((await values(place))[0]).toBe("/sd/turner-county/irene/");
    });

    test("writes no alias for the path the place keeps", async () => {
      const aliases = async (aliasParent: "turner" | "clay") =>
        (
          await edition({
            displayName: "Irene",
            parent: "clay",
            aliasParent,
          }).context.toMutations()
        )
          .filter((mutation) => mutation.kind === "LocationPathAliasCreate")
          .map((mutation) => mutation.metadata.name);
      expect(await aliases("turner")).toEqual([]);
      expect(await aliases("clay")).toEqual(["/sd/clay-county/irene/"]);
    });
  });

  test("LocationPathAliasFacade resolves its location_path_id to the target facade's id", async () => {
    const context = substrateContext({
      locationPaths: { mn: { canonicalId: "mn-location-path-id" } },
    });
    context.facadeFromSource("LocationPath", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "census",
      name: "mn",
      spec: {
        path: "/mn/",
        level: "state",
        resolution_class: "primary",
        display_name: "Minnesota",
        parent_location_path_id: null,
      },
    });
    const alias = context.facadeFromSource("LocationPathAlias", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "census",
      name: "/minnesota/",
      spec: { alias_path: "/minnesota/", location_path_id: "mn" },
    });

    expect(await alias.toMutation()).toMatchObject({
      kind: "LocationPathAliasCreate",
      metadata: { namespace: "census", name: "/minnesota/" },
      spec: {
        alias_path: "/minnesota/",
        location_path_id: "mn-location-path-id",
      },
    });
  });

  test("LocationPathFacade parent FK fails loud when the parent is not registered", async () => {
    // Resolve-or-fail: a parent_location_path_id that names no same-source path
    // (and no DB row) must throw, never mint a dangling reference.
    const context = substrateContext({
      locationPaths: {
        "ramsey-county": { canonicalId: "ramsey-county-location-path-id" },
      },
    });
    const child = context.facadeFromSource("LocationPath", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "census",
      name: "ramsey-county",
      spec: {
        path: "/mn/ramsey-county/",
        level: "administrative_area",
        resolution_class: "primary",
        display_name: "Ramsey County",
        parent_location_path_id: "mn",
      },
    });

    await expect(child.toMutation()).rejects.toThrow(
      /references LocationPath "mn", which does not exist/,
    );
  });

  test("LocationPathAliasFacade fails loud when its target path is not registered", async () => {
    const context = substrateContext();
    const alias = context.facadeFromSource("LocationPathAlias", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "census",
      name: "/minnesota/",
      spec: { alias_path: "/minnesota/", location_path_id: "mn" },
    });

    // Neither same-run nor an imported path/alias resolves the reference.
    await expect(alias.toMutation()).rejects.toThrow(
      /references LocationPath "mn", which does not exist/,
    );
  });
});

describe("CivilCase cross-source convergence (ADR 0028)", () => {
  const caseId = "txnd:3:23-cv-001";
  const civilCaseSpec = {
    id: caseId,
    title: "Doe v. City of Irving",
    cause_number: "3:23-cv-001",
    court: "txnd",
    filed_date: "2023-04-01",
    claims_summary: "Original summary.",
    slug: "doe-v-city-of-irving-txnd-3-23-cv-001",
    outcome: null,
    primary_source_url: "https://clearinghouse.net/case/1/",
    date_terminated: null,
    location_path_id: "tx",
  };
  // The DB row a prior source (Clearinghouse) would have created: same natural
  // id, location resolved to its canonical location_path_id.
  const resolvedRow = {
    ...civilCaseSpec,
    location_path_id: "tx-location-path-id",
  };

  // These tests are about identity, not the complaint summary: the case's
  // address is not a CourtListener docket, so no complaint call is made.
  const noComplaintCalls: ServiceClients = {
    ...unusedServiceClients(),
    courtListener: {
      searchComplaints: async () => {
        throw new Error("No search is made by an import.");
      },
      docketParties: async () => {
        throw new Error("No parties are asked for by an import.");
      },
      saved: () => true,
      docket: async () => {
        throw new Error("No docket is asked for by an import.");
      },
      docketEntries: async () => {
        throw new Error(
          "No docket entries are asked for a case whose address is not a CourtListener docket.",
        );
      },
      skips: () => [],
    },
  };

  function civilCaseContext(
    databaseCivilCases: Record<string, unknown>[] = [],
  ) {
    return new DataContext({
      client: new CurrentRowClient(
        databaseCivilCases.length > 0
          ? { "public.civil_cases": databaseCivilCases }
          : {},
        { locationPaths: [txLocationPath] },
      ),
      commandName: "command-name",
      serviceClients: noComplaintCalls,
      ledger: fakeSourceNameLedger({
        agencies: {},
        personnel: {},
        agencyPersonnel: {},
        locationPaths: {},
      }),
    });
  }

  test.each(["com/courtlistener/www/api", "net/clearinghouse/api"])(
    "%s preserves a mapped production case ID, slug and dependent references after reset",
    async (namespace) => {
      const rootDir = await mkdtemp(path.join(os.tmpdir(), "case-identity-"));
      const originalId = "original-case-id";
      await SourceNameToCanonicalId.write(
        path.join(
          resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
          "CivilCase",
        ),
        SourceNameToCanonicalId.new({
          metadata: { namespace, name: caseId },
          spec: { kind: "CivilCase", canonicalId: originalId },
        }),
      );
      await SourceNameToCanonicalId.write(
        path.join(
          resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
          "AgencyPersonnel",
        ),
        SourceNameToCanonicalId.new({
          metadata: { namespace, name: "assignment" },
          spec: {
            kind: "AgencyPersonnel",
            canonicalId: "canonical-assignment",
          },
        }),
      );
      const context = new DataContext({
        client: new CurrentRowClient({}, { locationPaths: [txLocationPath] }),
        commandName: "command-name",
        serviceClients: noComplaintCalls,
        ledger: createSourceNameToCanonicalIdLedger({ rootDir }),
        resolvedPropertyStore: {
          read: async ({ subject, targetProperty }) =>
            subject.name === originalId && targetProperty === "slug"
              ? "original-published-slug"
              : undefined,
          write: async () => {},
        },
      });
      const source = { apiVersion: INTAKE_API_VERSION, namespace } as const;
      context
        .facadeFromSource("CivilCase", { ...source, name: caseId })
        .merge(civilCaseSpec);
      context
        .facadeFromSource("CivilCasePersonnel", {
          ...source,
          name: "case-personnel",
        })
        .merge({ civil_case_id: caseId, agency_personnel_id: "assignment" });
      context
        .facadeFromSource("CivilCaseLink", { ...source, name: "case-link" })
        .merge({
          civil_case_id: caseId,
          url: "https://example.com/docket",
          title: "Docket",
        });
      const otherNamespace =
        namespace === "com/courtlistener/www/api"
          ? "net/clearinghouse/api"
          : "com/courtlistener/www/api";
      await SourceNameToCanonicalId.write(
        path.join(
          resolveSourceNameToCanonicalIdPath(otherNamespace, { rootDir }),
          "CivilCase",
        ),
        SourceNameToCanonicalId.new({
          metadata: { namespace: otherNamespace, name: caseId },
          spec: { kind: "CivilCase", canonicalId: originalId },
        }),
      );
      const secondCase = context.facadeFromSource("CivilCase", {
        ...source,
        namespace: otherNamespace,
        name: caseId,
      });
      secondCase.merge({
        ...civilCaseSpec,
        claims_summary: "Second source summary.",
      });
      // ID lookup completion must not change which source is applied last.
      await secondCase.value("id");
      const mutations = await context.toMutations();
      expect(
        mutations.filter((m) => m.kind === "CivilCaseCreate"),
      ).toHaveLength(1);
      expect(mutations.find((m) => m.kind === "CivilCaseUpdate")).toMatchObject(
        {
          metadata: { name: originalId },
          spec: {
            operations: expect.arrayContaining([
              expect.objectContaining({
                path: "claims_summary",
                from: "Original summary.",
                to: "Second source summary.",
              }),
            ]),
          },
        },
      );
      expect(mutations.find((m) => m.kind === "CivilCaseCreate")).toMatchObject(
        { spec: { id: originalId, slug: "original-published-slug" } },
      );
      expect(
        mutations.find((m) => m.kind === "CivilCasePersonnelCreate"),
      ).toMatchObject({
        spec: {
          id: `${originalId}|canonical-assignment`,
          civil_case_id: originalId,
          agency_personnel_id: "canonical-assignment",
        },
      });
      expect(
        mutations.find((m) => m.kind === "CivilCaseLinkCreate"),
      ).toMatchObject({ spec: { civil_case_id: originalId } });
    },
  );

  test("the first source creates the CivilCase keyed by its natural id, not a cuid", async () => {
    const context = civilCaseContext();
    const civilCase = context.facadeFromSource("CivilCase", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "net/clearinghouse/api",
      name: caseId,
    });
    civilCase.merge(civilCaseSpec);
    expect(await context.toMutations()).toMatchObject([
      {
        kind: "CivilCaseCreate",
        metadata: { namespace: "net/clearinghouse/api", name: caseId },
        spec: { id: caseId, cause_number: "3:23-cv-001" },
      },
    ]);
  });

  test("a second source with the same docket converges onto that row (update, not a duplicate)", async () => {
    // CourtListener imports the same docket. Same natural id -> the facade finds
    // the existing row and emits an update; there is no second CivilCase.
    const context = civilCaseContext([resolvedRow]);
    const civilCase = context.facadeFromSource("CivilCase", {
      apiVersion: INTAKE_API_VERSION,
      namespace: "com/courtlistener/www/api",
      name: caseId,
    });
    civilCase.merge({ ...civilCaseSpec, claims_summary: "Updated summary." });
    expect(await context.toMutations()).toMatchObject([
      {
        kind: "CivilCaseUpdate",
        metadata: { namespace: "com/courtlistener/www/api", name: caseId },
        spec: {
          operations: expect.arrayContaining([
            expect.objectContaining({
              action: "set",
              path: "claims_summary",
              from: "Original summary.",
              to: "Updated summary.",
            }),
          ]),
        },
      },
    ]);
  });
});

describe("durable business-key identities", () => {
  const cases = [
    {
      kind: "AgencyArrestProfile",
      table: "public.agency_arrest_profile",
      spec: { agency_id: "agency" },
      row: { id: "original-agency-profile-id", agency_id: "agency-id" },
    },
    {
      kind: "AuthorityLicense",
      table: "public.authority_license",
      spec: { licensing_authority_id: "authority", name: "Peace Officer" },
      row: {
        id: "original-type-id",
        licensing_authority_id: "authority-id",
        name: "Peace Officer",
      },
    },
    {
      kind: "License",
      table: "public.license",
      spec: { personnel_id: "person", authority_license_id: "type" },
      row: {
        id: "original-license-id",
        personnel_id: "person-id",
        authority_license_id: "type-id",
      },
    },
    {
      kind: "ArrestProfile",
      table: "public.arrest_profile",
      spec: { agency_personnel_id: "assignment" },
      row: { id: "original-profile-id", agency_personnel_id: "assignment-id" },
    },
  ];

  async function workspace(): Promise<string> {
    const rootDir = await mkdtemp(
      path.join(os.tmpdir(), "business-key-reset-"),
    );
    for (const namespace of ["source-a", "source-b"]) {
      for (const [kind, name, canonicalId] of [
        ["LicensingAuthority", "authority", "authority-id"],
        ["Agency", "agency", "agency-id"],
        ["Personnel", "person", "person-id"],
        ["AuthorityLicense", "type", "type-id"],
        ["AgencyPersonnel", "assignment", "assignment-id"],
      ]) {
        await SourceNameToCanonicalId.write(
          path.join(
            resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
            kind,
          ),
          SourceNameToCanonicalId.new({
            metadata: { namespace, name },
            spec: { kind, canonicalId },
          }),
        );
      }
    }
    return rootDir;
  }

  for (const fixture of cases) {
    for (const recoverExisting of [false, true]) {
      test(`${fixture.kind} preserves its minted identity across a fresh context and empty database${recoverExisting ? ", ignoring an unmapped database row" : ""}`, async () => {
        const rootDir = await workspace();
        const first = new DataContext({
          ledger: createSourceNameToCanonicalIdLedger({ rootDir }),
          client: new CurrentRowClient(
            recoverExisting ? { [fixture.table]: [fixture.row] } : {},
          ),
        });
        const source = {
          apiVersion: INTAKE_API_VERSION,
          namespace: "source-a",
          name: "first-record",
          spec: fixture.spec,
        } as const;
        const ids = await Promise.all([
          first.facadeFromSource(fixture.kind, source).value("id"),
          first
            .facadeFromSource(fixture.kind, {
              ...source,
              name: "same-key-variant",
            })
            .value("id"),
        ]);
        expect(ids[1]).toBe(ids[0]);
        expect(ids[0]).not.toBe(fixture.row.id);

        // Reopen the actual on-disk ledger, discard all command memory and DB rows.
        const second = new DataContext({
          ledger: createSourceNameToCanonicalIdLedger({ rootDir }),
          client: new EmptyDatabaseClient(),
        });
        expect(
          await second
            .facadeFromSource(fixture.kind, {
              ...source,
              namespace: "source-b",
              name: "another-source-record",
            })
            .value("id"),
        ).toBe(ids[0]);

        const staleDatabase = new DataContext({
          ledger: createSourceNameToCanonicalIdLedger({ rootDir }),
          client: new CurrentRowClient({
            [fixture.table]: [{ ...fixture.row, id: "replacement-id" }],
          }),
        });
        expect(
          await staleDatabase
            .facadeFromSource(fixture.kind, source)
            .value("id"),
        ).toBe(ids[0]);
      });
    }
  }
});

test("ReviewPersonnel preserves a mapped historical identity and its resolved references", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "manual-review-link-"));
  const namespace = "org/policeconduct/manual";
  for (const [kind, name, canonicalId] of [
    ["ReviewPersonnel", "legacy-link", "original-link-id"],
    ["AgencyPersonnel", "assignment", "original-assignment-id"],
  ]) {
    await SourceNameToCanonicalId.write(
      path.join(
        resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
        kind,
      ),
      SourceNameToCanonicalId.new({
        metadata: { namespace, name },
        spec: { kind, canonicalId },
      }),
    );
  }
  const context = new DataContext({
    client: new EmptyDatabaseClient(),
    ledger: createSourceNameToCanonicalIdLedger({ rootDir }),
  });
  context.facadeFromSource("Review", {
    apiVersion: INTAKE_API_VERSION,
    namespace,
    name: "published-review",
    spec: { id: "published-review", title: "Original report" },
  });
  const link = context.facadeFromSource("ReviewPersonnel", {
    apiVersion: INTAKE_API_VERSION,
    namespace,
    name: "legacy-link",
    spec: { review_id: "published-review", agency_personnel_id: "assignment" },
  });
  expect(await link.toMutation()).toMatchObject({
    kind: "ReviewPersonnelCreate",
    metadata: { name: "original-link-id" },
    spec: {
      id: "original-link-id",
      review_id: "published-review",
      agency_personnel_id: "original-assignment-id",
    },
  });
});

test("an Arrest and its rows take stable IDs from their source names and link the agency and officer of the roster", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "arrest-records-"));
  const namespace = "gov/example/arrests";
  for (const [kind, name, canonicalId] of [
    ["Agency", "agency", "agency-id"],
    ["AgencyPersonnel", "assignment", "assignment-id"],
  ]) {
    await SourceNameToCanonicalId.write(
      path.join(
        resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
        kind,
      ),
      SourceNameToCanonicalId.new({
        metadata: { namespace, name },
        spec: { kind, canonicalId },
      }),
    );
  }
  const records: [string, string, Record<string, unknown>][] = [
    [
      "PoliceBeat",
      "A1",
      {
        agency_id: "agency",
        code: "A1",
        name: "Beat A1",
        geometry: { type: "Polygon", coordinates: [] },
      },
    ],
    [
      "Arrest",
      "1000001",
      {
        agency_id: "agency",
        booking_number: "1000001",
        arrestee_name: "EXAMPLE,PERSON",
        arrest_date: "2024-01-03",
        source_row_count: 1,
      },
    ],
    [
      "ArrestIncident",
      "1000001:incident:1",
      {
        arrest_id: "1000001",
        source_ordinal: 1,
        incident_number: "24-000001",
        arrest_location: "100 EXAMPLE RD",
        police_beat_id: "A1",
        beat_status: "matched",
        income_status: "missing_residential_address",
      },
    ],
    [
      "ArrestAgencyPersonnel",
      "1000001:officer:assignment",
      {
        arrest_id: "1000001",
        agency_personnel_id: "assignment",
        role: "arresting",
        source_officer_name: "SYNTHETIC,OFFICER",
      },
    ],
    [
      "ArrestCharge",
      "1000001:charge:1",
      {
        arrest_id: "1000001",
        charge_code: "C1",
        charge_literal: "SYNTHETIC CHARGE  ",
        charge_level: "MA",
        source_ordinal: 1,
      },
    ],
    [
      "ArrestOffense",
      "1000001:offense:1",
      {
        arrest_id: "1000001",
        offense_code: "O1",
        description: "SYNTHETIC OFFENSE",
        source_offenses: "1",
        source_ordinal: 1,
      },
    ],
  ];
  const mutationsOfARun = async () => {
    const context = new DataContext({
      client: new EmptyDatabaseClient(),
      ledger: createSourceNameToCanonicalIdLedger({ rootDir }),
    });
    for (const [kind, name, spec] of records)
      context.facadeFromSource(kind, {
        apiVersion: INTAKE_API_VERSION,
        namespace,
        name,
        spec,
      });
    return (await context.toMutations()) as {
      kind: string;
      spec: Record<string, unknown>;
    }[];
  };
  const mutations = await mutationsOfARun();
  const specOf = (kind: string) =>
    mutations.find((mutation) => mutation.kind === kind)!.spec;
  const arrestId = specOf("ArrestCreate").id;
  const beatId = specOf("PoliceBeatCreate").id;
  expect(arrestId).not.toBe("1000001");
  expect(specOf("PoliceBeatCreate")).toMatchObject({ agency_id: "agency-id" });
  expect(specOf("ArrestCreate")).toMatchObject({
    agency_id: "agency-id",
    booking_number: "1000001",
    arrestee_name: "EXAMPLE,PERSON",
  });
  expect(specOf("ArrestIncidentCreate")).toMatchObject({
    arrest_id: arrestId,
    source_ordinal: 1,
    incident_number: "24-000001",
    police_beat_id: beatId,
  });
  expect(specOf("ArrestAgencyPersonnelCreate")).toMatchObject({
    arrest_id: arrestId,
    agency_personnel_id: "assignment-id",
  });
  expect(specOf("ArrestChargeCreate")).toMatchObject({
    arrest_id: arrestId,
    charge_literal: "SYNTHETIC CHARGE  ",
  });
  expect(specOf("ArrestOffenseCreate")).toMatchObject({ arrest_id: arrestId });

  // A second run on the same workspace gives every row the same ID.
  expect(
    (await mutationsOfARun()).map((mutation) => [
      mutation.kind,
      mutation.spec.id,
    ]),
  ).toEqual(mutations.map((mutation) => [mutation.kind, mutation.spec.id]));
});
