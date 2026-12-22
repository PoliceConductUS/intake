import { requireTransformCompletion } from "../../state/transform-completion.js";
import { intakeWorkspace } from "../../command-directory.js";
import { buildServiceClients } from "../../service-clients.js";
import type { ServiceSkips } from "../../../shared/services/client-base.js";
import type { ServiceClients } from "../../../shared/services/index.js";
import { readLocationPathById } from "../../database/location-paths.js";
import { loadPropertyCorrections } from "../../../shared/io/property-corrections.js";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { createCensusAgencyCoordinateResolver } from "./agency-coordinate-resolver.js";
import { resolveImportAddress } from "./agency-address-resolution.js";
import type {
  AgencyCoordinateRequest,
  AgencyCoordinateResolution,
} from "./agency-coordinate-types.js";
import { assertGeneratedSchemaCurrent } from "./assert-schema-current.js";
import { validateArtifactRecords } from "./validate-artifact-records.js";
import { loadDatabaseSchemaMetadata } from "../../database/schema.js";
import {
  defaultDatabaseClientFactory,
  type DatabaseClient,
  type DatabaseClientFactory,
} from "../../database/index.js";
import { readDatabaseRecordsByColumn } from "../../database/entities.js";
import { DataContext } from "./data-context.js";
import type { Finding } from "../../../shared/data-annotations.js";
import { isRegistryKind } from "./facades/resolver-registry.js";
import type { ApplyArtifactMutationResult } from "./artifact-mutation.js";
import { readImportArtifacts } from "./artifacts-reader.js";
import {
  Artifacts,
  type ArtifactsEnvelope,
} from "../../../shared/io/Artifacts.js";
import {
  LocationPathGeometries,
  LocationPathGeometry,
} from "../../../shared/io/index.js";
import { recordOrigin } from "../../transform/source-transform.js";
import {
  DatabaseMutations,
  type DatabaseMutationItem,
  type DatabaseMutationsEnvelope,
} from "./io/DatabaseMutations.js";
import { LocationPathGeometryCreate } from "./io/LocationPathGeometryCreate.js";
import { LocationPathGeometryUpdate } from "./io/LocationPathGeometryUpdate.js";
import { valuesEqual } from "../../../shared/values-equal.js";
import { geoJsonValue } from "../../database/location-path-spatial.js";
import {
  countDatabaseMutations,
  type DatabaseMutationCounts,
} from "./io/DatabaseMutationCounts.js";
import {
  createSourceNameToCanonicalIdLedger,
  type SourceNameToCanonicalIdLedger,
} from "../../state/source-name-to-canonical-id/index.js";
import {
  readResolvedProperty,
  createResolvedSlugOwnerLookup,
  type ResolvedPropertyCacheInput,
  type ResolvedPropertySource,
  writeResolvedProperty,
} from "../../state/resolved-property/index.js";
import { replayDatabaseMutations } from "../../replay/database-mutations/config.js";
import {
  IMPORT_ARTIFACT_KINDS,
  INTAKE_API_VERSION,
  sourceNameForImportRecord,
} from "../../../shared/io/import-types.js";
import { importTypeMetadata } from "../../../shared/io/import-type-metadata.js";

type ImportLogger = {
  debug(object: Record<string, unknown>, message: string): void;
  info(message: string): void;
  info(object: Record<string, unknown>, message: string): void;
  warn?(object: Record<string, unknown>, message: string): void;
  error?(object: Record<string, unknown>, message: string): void;
};

export type ImportArtifactsResult =
  | {
      ok: true;
      counts: DatabaseMutationCounts;
      /** The envelope built in memory. A dry import writes it nowhere. */
      databaseMutations: DatabaseMutationsEnvelope;
      /** Where an applied import wrote the envelope it applied. */
      databaseMutationsPath?: string;
      serviceSkips: ServiceSkips[];
    }
  | { ok: false; error: Error };

export type ImportArtifactsCommandInput = {
  artifactsPath: string;
  env?: Record<string, string | undefined>;
  dryImport?: boolean;
  logger?: ImportLogger;
  resolveAgencyCoordinates?: (
    requests: AgencyCoordinateRequest[],
  ) => Promise<AgencyCoordinateResolution[]>;
  commandDirectory?: string;
  commandName?: string;
  clientFactory?: DatabaseClientFactory;
  /** `data reset --no-acquire`: use a cached successful call result as it is. */
  keepCachedCallResults?: boolean;
  /** `data reset`: the transform's input and Artifacts were checked when it recorded them. */
  insideReset?: true;
  serviceClients?: ServiceClients;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function valueAsRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  throw new Error("Artifacts record must be an object.");
}

export function addSourceFacades(
  dataContext: DataContext,
  artifacts: ArtifactsEnvelope,
): void {
  const namespace = artifacts.metadata.namespace;
  for (const artifactKind of IMPORT_ARTIFACT_KINDS) {
    const recordKind = importTypeMetadata[artifactKind].recordKind;
    // Stream-only kinds (LocationPathGeometry) have no facade; every other kind
    // resolves through the registry (see STREAM_ONLY_KINDS in resolver-registry).
    if (!isRegistryKind(recordKind)) {
      continue;
    }
    for (const artifact of artifacts.spec.artifacts.filter(
      (item) => item.kind === artifactKind,
    )) {
      for (const [recordName, rawRecord] of Object.entries(
        artifact.spec.records,
      )) {
        // A record is an envelope (ADR 0034): its metadata rides with it whole
        // (ADR 0040), never folded into the spec (the payload).
        const record = rawRecord as {
          metadata?: {
            name?: string;
            action?: "PUT" | "PATCH" | "POST";
            selector?: Record<string, unknown>;
            defects?: Finding[];
          };
          spec: Record<string, unknown>;
        };
        dataContext.facadeFromSource(recordKind, {
          ...record.metadata,
          apiVersion: INTAKE_API_VERSION,
          namespace,
          name: sourceNameForImportRecord(recordName, record.spec),
          origin: recordOrigin(record.spec),
          spec: valueAsRecord(record.spec),
          sourceFile: artifact.recordSources?.[recordName],
        });
      }
    }
  }
}

type ImportArtifactsPipelineContext = {
  commandInput: ImportArtifactsCommandInput;
  artifactsPath: string;
  commandName: string;
  workspaceRoot: string;
  artifacts?: ArtifactsEnvelope;
  artifactMutation?: ApplyArtifactMutationResult;
  ledger: SourceNameToCanonicalIdLedger;
  databaseMutationCounts?: DatabaseMutationCounts;
  databaseMutations?: DatabaseMutationsEnvelope;
  databaseMutationsPath?: string;
  serviceClients?: ServiceClients;
};

type ImportArtifactsPipelineStage = (
  context: ImportArtifactsPipelineContext,
) => Promise<ImportArtifactsPipelineContext>;

const databaseImportArtifactKinds = IMPORT_ARTIFACT_KINDS.filter(
  (kind) =>
    "targetTable" in importTypeMetadata[kind] ||
    kind === "LocationPathGeometries",
);

const initialReadArtifactKinds = databaseImportArtifactKinds.filter(
  (kind) => kind !== "LocationPathGeometries",
);

async function readArtifactsStage(
  context: ImportArtifactsPipelineContext,
): Promise<ImportArtifactsPipelineContext> {
  context.commandInput.logger?.info("Reading Artifacts.");
  const sourceArtifacts = await Artifacts.read(context.artifactsPath, {
    raw: true,
  });
  await requireTransformCompletion(
    intakeWorkspace(context.commandInput.env ?? process.env),
    sourceArtifacts.metadata.namespace,
    context.artifactsPath,
    { insideReset: context.commandInput.insideReset },
  );
  // The reader applies explicit ADR 0012 command-local mutations.
  const { artifacts, artifactMutation } = await readImportArtifacts(
    context.artifactsPath,
    { includeKinds: initialReadArtifactKinds },
  );
  context.commandInput.logger?.debug(
    {
      artifactsPath: context.artifactsPath,
      namespace: artifacts.metadata.namespace,
      agencyCount: artifacts.spec.artifacts
        .filter((artifact) => artifact.kind === "Agencies")
        .reduce(
          (count, artifact) =>
            count + Object.keys(artifact.spec.records).length,
          0,
        ),
      personnelCount: artifacts.spec.artifacts
        .filter((artifact) => artifact.kind === "Personnel")
        .reduce(
          (count, artifact) =>
            count + Object.keys(artifact.spec.records).length,
          0,
        ),
      agencyPersonnelCount: artifacts.spec.artifacts
        .filter((artifact) => artifact.kind === "AgencyPersonnel")
        .reduce(
          (count, artifact) =>
            count + Object.keys(artifact.spec.records).length,
          0,
        ),
    },
    "Artifacts loaded.",
  );
  context.commandInput.logger?.info(
    `Artifacts namespace: ${artifacts.metadata.namespace}.`,
  );
  if (artifactMutation.applied) {
    context.commandInput.logger?.info(
      { artifactMutationPath: artifactMutation.reference.path },
      "Artifact mutations applied.",
    );
  }
  return { ...context, artifacts, artifactMutation };
}

async function validateArtifactRecordsStage(
  context: ImportArtifactsPipelineContext,
): Promise<ImportArtifactsPipelineContext> {
  if (context.artifacts === undefined) {
    throw new Error("Artifacts must be loaded before validating records.");
  }
  validateArtifactRecords(context.artifacts);
  return context;
}

/**
 * The agency-resolution dependencies the envelope-writing pass reaches through: the
 * coordinate geocoder (census, or an injected mock in tests), the administrative-area
 * resolver, and the `ResolvedProperty` cache read/write rooted at the workspace.
 */
function agencyResolutionDeps(context: ImportArtifactsPipelineContext) {
  const logger = context.commandInput.logger;
  return {
    resolveAgencyCoordinates:
      context.commandInput.resolveAgencyCoordinates ??
      createCensusAgencyCoordinateResolver(undefined, {
        onProgress: (event) => {
          if (event.stage === "batch") {
            logger?.info(
              { entityType: "agency", ...event },
              `Resolving agency address coordinates: batch ${event.batchIndex}/${event.batchCount}, ${event.batchSize} addresses (${event.total} total).`,
            );
            return;
          }
          logger?.info(
            {
              entityType: "agency",
              attempted: event.attempted,
              total: event.total,
              rowId: event.rowId,
            },
            `Resolving unresolved agency address coordinates (${event.attempted} of ${event.total}).`,
          );
        },
      }),
    lookupCachedSlugOwner: createResolvedSlugOwnerLookup(context.workspaceRoot),
    resolvedPropertyCache: {
      read: (input: ResolvedPropertyCacheInput) =>
        readResolvedProperty({ ...input, rootDir: context.workspaceRoot }),
      write: (
        input: ResolvedPropertyCacheInput & {
          value: unknown;
          source?: ResolvedPropertySource;
        },
      ) => writeResolvedProperty({ ...input, rootDir: context.workspaceRoot }),
    },
  };
}

async function closeClient(client: DatabaseClient): Promise<void> {
  try {
    await client.end();
  } catch {
    // The original connection or write error is the actionable failure.
  }
}

type RawLocationPathGeometryArtifact = {
  metadata: { namespace: string };
  spec: {
    records: Record<
      string,
      | { spec: Record<string, unknown> }
      | { ref: { path: string; kind: "LocationPathGeometry"; sha256?: string } }
    >;
  };
};

type StreamingGeometryRecord = {
  recordKey: string;
  spec: Record<string, unknown>;
};

function resolveRelativeArtifactPath(
  artifactsPath: string,
  artifactPath: string,
): string {
  return path.resolve(path.dirname(artifactsPath), artifactPath);
}

async function* readLocationPathGeometryRecords(
  artifactsPath: string,
  namespace: string,
): AsyncGenerator<StreamingGeometryRecord> {
  const artifacts = await Artifacts.read(artifactsPath, { raw: true });
  for (const artifactItem of artifacts.spec.artifacts) {
    if (
      ("ref" in artifactItem ? artifactItem.ref.kind : artifactItem.kind) !==
      "LocationPathGeometries"
    ) {
      continue;
    }

    const artifactPath =
      "ref" in artifactItem
        ? resolveRelativeArtifactPath(artifactsPath, artifactItem.ref.path)
        : artifactsPath;
    const artifact = (
      "ref" in artifactItem
        ? await LocationPathGeometries.read(artifactPath, {
            expectedKind: "LocationPathGeometries",
            expectedNamespace: namespace,
            expectedSha256: artifactItem.ref.sha256,
            raw: true,
          })
        : {
            metadata: {
              name: artifacts.metadata.name,
              namespace: artifacts.metadata.namespace,
            },
            spec: artifactItem.spec,
          }
    ) as RawLocationPathGeometryArtifact;

    for (const [recordKey, recordItem] of Object.entries(
      artifact.spec.records,
    )) {
      if ("ref" in recordItem) {
        const record = await LocationPathGeometry.read(recordItem.ref, {
          relativeTo: artifactPath,
          expectedNamespace: artifact.metadata.namespace,
        });
        if (record.metadata.name !== recordKey) {
          throw new Error(
            `LocationPathGeometries record metadata.name ${record.metadata.name} does not match expected record key ${recordKey}: ${artifactPath}`,
          );
        }
        yield { recordKey, spec: record.spec as Record<string, unknown> };
        continue;
      }

      yield { recordKey, spec: recordItem.spec };
    }
  }
}

function requiredStreamingString(
  recordKey: string,
  fieldName: string,
  value: unknown,
): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }

  throw new Error(
    `Artifacts location path geometry ${recordKey} is missing required field ${fieldName}.`,
  );
}

async function canonicalLocationPathIdForGeometry(
  recordKey: string,
  spec: Record<string, unknown>,
  namespace: string,
  ledger: SourceNameToCanonicalIdLedger,
): Promise<{ canonicalId: string; sourceLocationPathKey: string }> {
  const sourceLocationPathKey = requiredStreamingString(
    recordKey,
    "sourceLocationPathKey",
    spec.sourceLocationPathKey,
  );
  const sourceLocationPathId =
    typeof spec.location_path_id === "string" &&
    spec.location_path_id.trim().length > 0
      ? spec.location_path_id
      : undefined;
  // A geometry must reference an already-recorded location path; try the known
  // source-key candidates and fail loud when none resolves.
  for (const candidate of [
    sourceLocationPathKey,
    sourceLocationPathId,
    recordKey,
  ]) {
    if (candidate === undefined) {
      continue;
    }
    const canonicalId = await ledger.read(namespace, "LocationPath", candidate);
    if (canonicalId !== undefined && canonicalId.trim().length > 0) {
      return { canonicalId, sourceLocationPathKey };
    }
  }

  throw new Error(
    `Artifacts location path geometry ${recordKey} references unmapped location path ${sourceLocationPathKey}.`,
  );
}

// LocationPathGeometry records whose stored rows one query reads.
const GEOMETRY_RECORDS_IN_FLIGHT = 16;

export async function locationPathGeometryMutations(
  context: Pick<
    ImportArtifactsPipelineContext,
    "artifacts" | "artifactsPath" | "commandName" | "workspaceRoot" | "ledger"
  > & { commandInput: Pick<ImportArtifactsCommandInput, "logger"> },
  client: DatabaseClient,
): Promise<DatabaseMutationItem[]> {
  if (context.artifacts === undefined) {
    throw new Error(
      "Artifacts are required to build LocationPathGeometry mutations.",
    );
  }

  const mutations: DatabaseMutationItem[] = [];
  let processed = 0;
  const correctGeometry = await loadPropertyCorrections(
    context.workspaceRoot,
    context.artifacts.metadata.namespace,
    (message) => context.commandInput.logger?.info(message),
    (id) => readLocationPathById(client, id),
  );
  // A group of records resolves its canonical ids at once and reads their
  // stored rows in one query; mutations keep the record order.
  const namespace = context.artifacts.metadata.namespace;
  const resolve = async ({
    recordKey,
    spec: originalSpec,
  }: StreamingGeometryRecord) => {
    const spec = correctGeometry(
      "LocationPathGeometry",
      recordKey,
      originalSpec,
    );
    return {
      recordKey,
      spec,
      ...(await canonicalLocationPathIdForGeometry(
        recordKey,
        spec,
        namespace,
        context.ledger,
      )),
    };
  };
  const prepare = ({
    recordKey,
    spec,
    canonicalId,
    sourceLocationPathKey,
    existing,
  }: Awaited<ReturnType<typeof resolve>> & {
    existing: Record<string, unknown> | undefined;
  }): DatabaseMutationItem | undefined => {
    if (
      existing !== undefined &&
      valuesEqual(existing.boundary, geoJsonValue(spec.geometry))
    ) {
      return undefined;
    }
    // Built inline, as the chain entry holds it: the dry import writes no
    // mutation file of its own (owner, 2026-12-22).
    const mutation =
      existing === undefined
        ? LocationPathGeometryCreate.new({
            metadata: {
              name: canonicalId,
              namespace,
            },
            spec: {
              ...spec,
              location_path_id: canonicalId,
              sourceLocationPathKey,
            } as Parameters<typeof LocationPathGeometryCreate.new>[0]["spec"],
          })
        : LocationPathGeometryUpdate.new({
            metadata: {
              name: canonicalId,
              namespace,
            },
            spec: {
              operations: [
                {
                  action: "set",
                  path: "geometry",
                  from: JSON.stringify(existing.boundary),
                  to: spec.geometry,
                  reason: "Set LocationPathGeometry geometry.",
                  source: {
                    namespace,
                    command: { name: context.commandName },
                    kind: "LocationPathGeometry",
                    name: recordKey,
                  },
                },
              ],
            },
          });

    return {
      kind: mutation.kind,
      name: mutation.metadata.name,
      spec: mutation.spec,
    };
  };
  const flush = async (group: StreamingGeometryRecord[]): Promise<void> => {
    const resolved = await Promise.all(group.map(resolve));
    const stored = new Map(
      (
        await readDatabaseRecordsByColumn(
          client,
          "public.location_path_geometry",
          "location_path_id",
          resolved.map(({ canonicalId }) => canonicalId),
        )
      ).map((row) => [String(row.location_path_id), row]),
    );
    for (const record of resolved) {
      const item = prepare({
        ...record,
        existing: stored.get(record.canonicalId),
      });
      if (item === undefined) continue;
      mutations.push(item);
      processed += 1;
      if (processed % 1000 === 0) {
        context.commandInput.logger?.info(
          { entityType: "LocationPathGeometry", processed },
          `Prepared ${processed} location path geometry mutations.`,
        );
      }
    }
  };
  let group: StreamingGeometryRecord[] = [];
  for await (const record of readLocationPathGeometryRecords(
    context.artifactsPath,
    context.artifacts.metadata.namespace,
  )) {
    group.push(record);
    if (group.length >= GEOMETRY_RECORDS_IN_FLIGHT) {
      await flush(group);
      group = [];
    }
  }
  if (group.length > 0) await flush(group);

  if (processed > 0) {
    context.commandInput.logger?.info(
      { entityType: "LocationPathGeometry", processed },
      `Prepared ${processed} location path geometry mutations.`,
    );
  }

  return mutations;
}

// An applied import writes each geometry mutation to its own file in its
// command folder and refers to it, as before this change; only the dry import
// that `data generate` runs keeps them inline.
export async function writeGeometryMutationFiles(
  context: Pick<
    ImportArtifactsPipelineContext,
    "artifacts" | "commandName" | "commandInput"
  >,
  items: DatabaseMutationItem[],
): Promise<DatabaseMutationItem[]> {
  const commandDirectory = context.commandInput.commandDirectory;
  if (commandDirectory === undefined || context.artifacts === undefined) {
    throw new Error(
      "Artifacts and command directory are required to write LocationPathGeometry mutations.",
    );
  }
  const mutationDirectory = path.join(
    commandDirectory,
    `${context.commandName}.DatabaseMutations.records`,
  );
  await mkdir(mutationDirectory, { recursive: true });
  const namespace = context.artifacts.metadata.namespace;
  const refs: DatabaseMutationItem[] = [];
  for (const item of items) {
    if (!("kind" in item)) throw new Error("Geometry mutation must be inline.");
    const metadata = { name: item.name, namespace };
    const written =
      item.kind === "LocationPathGeometryCreate"
        ? await LocationPathGeometryCreate.write(
            mutationDirectory,
            LocationPathGeometryCreate.new({
              metadata,
              spec: item.spec as Parameters<
                typeof LocationPathGeometryCreate.new
              >[0]["spec"],
            }),
          )
        : await LocationPathGeometryUpdate.write(
            mutationDirectory,
            LocationPathGeometryUpdate.new({
              metadata,
              spec: item.spec as Parameters<
                typeof LocationPathGeometryUpdate.new
              >[0]["spec"],
            }),
          );
    refs.push({
      ref: {
        path: path.relative(commandDirectory, written.path),
        kind: item.kind as "LocationPathGeometryCreate",
      },
    });
  }
  return refs;
}

async function appendStreamingLocationPathGeometryMutations(
  context: ImportArtifactsPipelineContext,
  mutations: DatabaseMutationItem[],
): Promise<DatabaseMutationItem[]> {
  const databaseUrl = (context.commandInput.env ?? process.env).DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim().length === 0) {
    throw new Error(
      "DATABASE_URL is required to plan location path geometry mutations.",
    );
  }

  const client = (
    context.commandInput.clientFactory ?? defaultDatabaseClientFactory
  )(databaseUrl);
  try {
    await client.connect();
    const geometryMutations = await locationPathGeometryMutations(
      context,
      client,
    );
    return [
      ...mutations,
      ...(context.commandInput.dryImport === true
        ? geometryMutations
        : await writeGeometryMutationFiles(context, geometryMutations)),
    ];
  } finally {
    await client.end();
  }
}

async function writeDatabaseMutationsStage(
  context: ImportArtifactsPipelineContext,
): Promise<ImportArtifactsPipelineContext> {
  if (
    context.artifacts === undefined ||
    context.artifactMutation === undefined
  ) {
    throw new Error("Artifacts must be validated before writing.");
  }
  const artifacts = context.artifacts;
  const ledger = context.ledger;
  const logger = context.commandInput.logger;

  logger?.info("Building DatabaseMutations envelope.");
  const databaseUrl = (context.commandInput.env ?? process.env).DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim().length === 0) {
    throw new Error("DATABASE_URL is required to write database mutations.");
  }
  // Read-only connection (ADR 0019): validation and every facade's lazy
  // current-row read share it; the envelope is applied by the replay client.
  const deps = agencyResolutionDeps(context);
  const client = (
    context.commandInput.clientFactory ?? defaultDatabaseClientFactory
  )(databaseUrl);
  try {
    await client.connect();
    await client.query("select 1");
  } catch (error) {
    await closeClient(client);
    throw new Error(`Database connection failed: ${errorMessage(error)}`);
  }

  const serviceClients =
    context.commandInput.serviceClients ??
    buildServiceClients({
      workspace: intakeWorkspace(context.commandInput.env ?? process.env),
      namespace: artifacts.metadata.namespace,
      commandId: context.commandName,
      env: context.commandInput.env ?? process.env,
      keepCachedCallResults: context.commandInput.keepCachedCallResults,
      logger,
    });
  let databaseMutations;
  try {
    const { importSchema } = await loadDatabaseSchemaMetadata(client);
    assertGeneratedSchemaCurrent(importSchema.appliedMigrations);
    const dataContext = new DataContext({
      propertyCorrectionNamespace: artifacts.metadata.namespace,
      applyPropertyCorrections: await loadPropertyCorrections(
        context.workspaceRoot,
        context.artifacts!.metadata.namespace,
        (message) => context.commandInput.logger?.info(message),
        (id) => readLocationPathById(client, id),
      ),
      client,
      logger,
      ledger,
      commandName: context.commandName,
      resolvedPropertyStore: deps.resolvedPropertyCache,
      lookupCachedSlugOwner: deps.lookupCachedSlugOwner,
      resolveAddress: (input) => resolveImportAddress(input, deps),
      serviceClients,
    });

    addSourceFacades(dataContext, artifacts);
    databaseMutations = await dataContext.toDatabaseMutations({
      namespace: artifacts.metadata.namespace,
      name: context.commandName,
      sourceArtifactsName: artifacts.metadata.name,
      sourceArtifactsPath: context.artifactsPath,
      sourceArtifactsDigest: await Artifacts.digest(context.artifactsPath),
      databaseSchema: importSchema,
      ...(context.artifactMutation.applied
        ? { artifactMutation: context.artifactMutation.reference }
        : {}),
    });
  } finally {
    await closeClient(client);
  }
  databaseMutations.spec.mutations =
    await appendStreamingLocationPathGeometryMutations(
      context,
      databaseMutations.spec.mutations,
    );
  const databaseMutationCounts = countDatabaseMutations(
    databaseMutations.spec.mutations,
  );
  if (context.commandInput.dryImport === true) {
    // `data generate` writes this envelope once, into the chain (owner,
    // 2026-12-22); the dry import writes no copy into its command folder.
    logger?.info("Dry run enabled; database create/read/update skipped.");
    return {
      ...context,
      databaseMutationCounts,
      databaseMutations,
      serviceClients,
    };
  }

  if (context.commandInput.commandDirectory === undefined) {
    throw new Error(
      "Command directory is required to write DatabaseMutations.",
    );
  }
  await mkdir(context.commandInput.commandDirectory, { recursive: true });
  const databaseMutationsEnvelope = await DatabaseMutations.write(
    context.commandInput.commandDirectory,
    databaseMutations,
  );
  logger?.info(
    { databaseMutationsPath: databaseMutationsEnvelope.path },
    "DatabaseMutations envelope written.",
  );
  logger?.info("Applying DatabaseMutations envelope.");
  const replayResult = await replayDatabaseMutations({
    databaseMutationsPath: databaseMutationsEnvelope.path,
    env: context.commandInput.env,
    clientFactory: context.commandInput.clientFactory,
  });
  if (!replayResult.ok) {
    throw replayResult.error;
  }
  logger?.info("Database records created/read/updated.");
  return {
    ...context,
    databaseMutationCounts: replayResult.counts,
    databaseMutations,
    databaseMutationsPath: databaseMutationsEnvelope.path,
    serviceClients,
  };
}

const importArtifactsPipelineStages: ImportArtifactsPipelineStage[] = [
  // readArtifactsStage applies artifact mutations as part of reading (the reader
  // delegate), so there is no separate apply-mutations stage.
  readArtifactsStage,
  validateArtifactRecordsStage,
  // Prepares, validates, emits, and applies in one pass over a single DataContext.
  writeDatabaseMutationsStage,
];

export async function importArtifacts(
  commandInput: ImportArtifactsCommandInput,
): Promise<ImportArtifactsResult> {
  if (
    commandInput.commandName === undefined ||
    commandInput.commandName.trim().length === 0
  ) {
    return {
      ok: false,
      error: new Error("Command name is required to import artifacts."),
    };
  }

  let workspaceRoot: string;
  try {
    workspaceRoot = intakeWorkspace(commandInput.env ?? process.env);
  } catch (error) {
    return { ok: false, error: asError(error) };
  }
  let context: ImportArtifactsPipelineContext = {
    commandInput,
    artifactsPath: commandInput.artifactsPath,
    commandName: commandInput.commandName,
    workspaceRoot,
    ledger: createSourceNameToCanonicalIdLedger({ rootDir: workspaceRoot }),
  };
  try {
    for (const stage of importArtifactsPipelineStages) {
      context = await stage(context);
    }
  } catch (error) {
    return { ok: false, error: asError(error) };
  }
  if (
    context.databaseMutationCounts === undefined ||
    context.databaseMutations === undefined
  ) {
    return {
      ok: false,
      error: new Error(
        "DatabaseMutations pipeline finished without mutation counts.",
      ),
    };
  }
  return {
    ok: true,
    counts: context.databaseMutationCounts,
    databaseMutations: context.databaseMutations,
    ...(context.databaseMutationsPath === undefined
      ? {}
      : { databaseMutationsPath: context.databaseMutationsPath }),
    serviceSkips: context.serviceClients?.skips() ?? [],
  };
}
