import { createHash } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { ARTIFACT_MODULES, RECORD_ENVELOPES } from "./artifact-modules.js";
import {
  IMPORT_ARTIFACT_KINDS,
  compareImportArtifactKinds,
  type ImportArtifactKind,
} from "./import-types.js";
import { INTAKE_API_VERSION } from "./intake-api-version.js";
import {
  readYamlDocumentDigest,
  readYamlDocumentFile,
  withPreReadYamlDocumentFile,
  writeYamlDocumentFile,
} from "./internal/yaml-document.js";
import { firstIssuePath, yamlDigest, yamlResourcePath } from "./resource.js";

export type { ImportArtifactKind };

type EnvelopeReadRef =
  | { path: string; kind?: string; sha256?: string }
  | { ref: { path: string; kind?: string; sha256?: string } };

type EnvelopeReadOptions = {
  expectedNamespace?: string;
  relativeTo?: string;
};

function formatError(error: z.ZodError): string {
  return `Artifacts is malformed at ${firstIssuePath(error)}.`;
}

function refValue(pathOrRef: string | EnvelopeReadRef): {
  path: string;
  kind?: string;
  sha256?: string;
} {
  if (typeof pathOrRef === "string") {
    return { path: pathOrRef };
  }
  if ("ref" in pathOrRef) {
    return pathOrRef.ref;
  }
  return pathOrRef;
}

function resolveReadPath(
  pathOrRef: string | EnvelopeReadRef,
  options: EnvelopeReadOptions,
): { filePath: string; kind?: string; sha256?: string } {
  const ref = refValue(pathOrRef);
  if (typeof pathOrRef === "string" || path.isAbsolute(ref.path)) {
    return { ...ref, filePath: ref.path };
  }
  if (
    options.relativeTo === undefined ||
    options.relativeTo.trim().length === 0
  ) {
    throw new Error(
      `Relative ${ref.kind ?? "Artifacts"} ref requires relativeTo.`,
    );
  }

  const baseDirectory = path.dirname(options.relativeTo);
  const resolvedPath = path.resolve(baseDirectory, ref.path);
  const relativePath = path.relative(baseDirectory, resolvedPath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    throw new Error(
      `${ref.kind ?? "Artifacts"} ref.path escapes its directory: ${ref.path}`,
    );
  }
  return { ...ref, filePath: resolvedPath };
}

const metadataSchema = z
  .object({
    name: z.string().trim().min(1),
    namespace: z.string().trim().min(1),
    labels: z.record(z.string(), z.string()).optional(),
    annotations: z.record(z.string(), z.string()).optional(),
    producedAt: z.string().trim().min(1).optional(),
    producer: z.string().trim().min(1).optional(),
  })
  .strict();

const artifactKindSchema = z.enum(IMPORT_ARTIFACT_KINDS);
const artifactSpecSchemas: Record<string, z.ZodType> = Object.fromEntries(
  IMPORT_ARTIFACT_KINDS.map((kind) => [
    kind,
    ARTIFACT_MODULES[kind].envelope.schema.shape.spec,
  ]),
);
const artifactReferenceSchema = z
  .object({
    ref: z
      .object({
        path: z.string().trim().min(1),
        kind: artifactKindSchema,
        sha256: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      })
      .strict(),
  })
  .strict();
const inlineArtifactSchema = z
  .object({
    kind: artifactKindSchema,
    spec: z.record(z.string(), z.unknown()),
  })
  .strict()
  .superRefine((artifact, context) => {
    const specSchema = artifactSpecSchemas[artifact.kind];
    const result = specSchema.safeParse(artifact.spec);
    if (!result.success) {
      for (const issue of result.error.issues) {
        context.addIssue({ ...issue, path: ["spec", ...issue.path] });
      }
    }
  });

const schema = z
  .object({
    apiVersion: z.literal(INTAKE_API_VERSION),
    kind: z.literal("Artifacts"),
    metadata: metadataSchema,
    spec: z
      .object({
        artifacts: z.array(
          z.union([artifactReferenceSchema, inlineArtifactSchema]),
        ),
      })
      .strict(),
  })
  .strict();

type ArtifactsEnvelopeResource = z.infer<typeof schema>;
export type ArtifactsInput = Omit<
  z.infer<typeof schema>,
  "apiVersion" | "kind"
>;

function parseArtifacts(value: unknown): ArtifactsEnvelopeResource {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(
      result.error.issues
        .map((issue) => {
          let rejected: unknown = value;
          for (const segment of issue.path) {
            rejected =
              rejected !== null && typeof rejected === "object"
                ? Reflect.get(rejected, segment)
                : undefined;
          }
          return (
            formatError(new z.ZodError([issue])) +
            " " +
            issue.message +
            " Received: " +
            (JSON.stringify(rejected) ?? "undefined") +
            "."
          );
        })
        .join("\n"),
    );
  }
  return result.data;
}

function newArtifacts(input: ArtifactsInput): ArtifactsEnvelopeResource {
  return parseArtifacts({
    apiVersion: INTAKE_API_VERSION,
    kind: "Artifacts",
    ...input,
  });
}

async function readArtifactsFile(
  pathOrRef: string | EnvelopeReadRef,
  options: EnvelopeReadOptions = {},
): Promise<ArtifactsEnvelopeResource> {
  const ref = resolveReadPath(pathOrRef, options);
  if (ref.kind !== undefined && ref.kind !== "Artifacts") {
    throw new Error(
      `Artifacts ref.kind ${ref.kind} does not match expected kind Artifacts: ${ref.filePath}`,
    );
  }
  const { contents, document } = await readYamlDocumentFile(
    ref.filePath,
    "Artifacts",
  );
  if (ref.sha256 !== undefined && yamlDigest(contents) !== ref.sha256) {
    throw new Error(`Artifacts sha256 mismatch: ${ref.filePath}`);
  }
  const envelope = parseArtifacts(document);
  if (
    options.expectedNamespace !== undefined &&
    envelope.metadata.namespace !== options.expectedNamespace
  ) {
    throw new Error(
      `Artifacts namespace ${envelope.metadata.namespace} does not match expected namespace ${options.expectedNamespace}: ${ref.filePath}`,
    );
  }
  return envelope;
}

async function writeArtifactsFile(
  directory: string,
  envelope: ArtifactsEnvelopeResource,
): Promise<{ path: string }> {
  const parsed = parseArtifacts(envelope);
  const filePath = yamlResourcePath(directory, parsed);
  await writeYamlDocumentFile(filePath, parsed);
  return { path: filePath };
}

export type ImportArtifactEnvelope = {
  apiVersion: string;
  kind: ImportArtifactKind;
  metadata: {
    name: string;
    namespace: string;
    labels?: Record<string, string>;
    annotations?: Record<string, string>;
    createdAt?: string;
    producedAt?: string;
    producer?: string;
  };
  spec: {
    warnings?: string[];
    audit?: Record<string, unknown>;
    records: Record<string, unknown>;
  };
};

export type ArtifactsArtifactReference = NonNullable<
  ArtifactsEnvelopeResource["spec"]["artifacts"]
>[number];

type InlineArtifactsArtifact = {
  kind: ImportArtifactKind;
  spec: Record<string, unknown> & {
    records: Record<string, unknown>;
  };
  /**
   * Absolute path of the file each record was read from, keyed by record key —
   * the per-record `.records/*.yaml` file, or the Artifacts file itself for
   * inline records. Attached at read time so a record's origin can travel with
   * the envelope and be cited in error messages. Absent when unresolved.
   */
  recordSources?: Record<string, string>;
};

export type ArtifactsEnvelope = Omit<ArtifactsEnvelopeResource, "spec"> & {
  spec: Omit<ArtifactsEnvelopeResource["spec"], "artifacts"> & {
    artifacts: InlineArtifactsArtifact[];
  };
};

type ArtifactsReadOptions = EnvelopeReadOptions & {
  raw?: boolean;
  includeKinds?: readonly ImportArtifactKind[];
};

type ArtifactReader = (
  filePath: string,
  options: {
    expectedKind?: ImportArtifactKind;
    expectedNamespace?: string;
    expectedSha256?: string;
  },
) => Promise<ImportArtifactEnvelope>;

type ArtifactEnvelopeType = {
  new: (input: any) => ImportArtifactEnvelope;
  read: (filePath: string, options: Record<string, unknown>) => Promise<any>;
  write: (
    directory: string,
    envelope: any,
    options?: { externalizeRecords?: boolean; recordsDirectory?: string },
  ) => Promise<{ path: string; sha256: string }>;
};

// Maximum records per artifact collection file. A kind's records are written as
// one inline collection, split into chunk files of this size so no single file
// grows unbounded (ADR 0002/0009). LocationPathGeometries are the exception —
// streamed to their own `.records` directory by the run emit-sink because a
// single geometry can be large on its own.
const ARTIFACT_RECORDS_PER_FILE = 10_000;
// Chunk files one Artifacts write serializes at once.
const ARTIFACT_CHUNKS_IN_FLIGHT = 16;

type ArtifactRecordSpec = {
  safeParse(
    value: unknown,
  ): { success: true; data: unknown } | { success: false; error: z.ZodError };
};

// All three maps are derived by looping over the generated ARTIFACT_MODULES, so
// no kind is enumerated by hand. A uniform view makes the heterogeneous per-kind
// read/write callable.
type RegisteredModule = {
  envelope: ArtifactEnvelopeType;
  recordSpec: ArtifactRecordSpec;
  read: (
    filePath: string,
    options: Parameters<ArtifactReader>[1],
  ) => Promise<ImportArtifactEnvelope>;
  write: ArtifactEnvelopeType["write"];
};
const MODULES = ARTIFACT_MODULES as unknown as Record<
  ImportArtifactKind,
  RegisteredModule
>;

const artifactReaders = Object.fromEntries(
  IMPORT_ARTIFACT_KINDS.map((kind) => [
    kind,
    (filePath: string, options: Parameters<ArtifactReader>[1]) =>
      MODULES[kind].read(filePath, { ...options, expectedKind: kind }),
  ]),
) as Record<ImportArtifactKind, ArtifactReader>;

const artifactEnvelopeTypes = Object.fromEntries(
  IMPORT_ARTIFACT_KINDS.map((kind) => [
    kind,
    { ...MODULES[kind].envelope, write: MODULES[kind].write },
  ]),
) as Record<ImportArtifactKind, ArtifactEnvelopeType>;

const artifactRecordSpecs = Object.fromEntries(
  IMPORT_ARTIFACT_KINDS.map((kind) => [kind, MODULES[kind].recordSpec]),
) as Record<ImportArtifactKind, ArtifactRecordSpec>;

function sortedArtifactReferences(
  artifactsEnvelope: ArtifactsEnvelopeResource,
  includeKinds?: readonly ImportArtifactKind[],
): ArtifactsArtifactReference[] {
  const includeKindSet =
    includeKinds === undefined ? undefined : new Set(includeKinds);
  return artifactsEnvelope.spec.artifacts
    .filter((artifact) => {
      if (includeKindSet === undefined) {
        return true;
      }
      const kind = "ref" in artifact ? artifact.ref.kind : artifact.kind;
      return includeKindSet.has(kind);
    })
    .sort((left, right) =>
      compareImportArtifactKinds(
        "ref" in left ? left.ref.kind : left.kind,
        "ref" in right ? right.ref.kind : right.kind,
      ),
    );
}

async function readArtifactReference(
  artifactsPath: string,
  artifactsNamespace: string,
  reference: Extract<ArtifactsArtifactReference, { ref: { path: string } }>,
): Promise<ImportArtifactEnvelope> {
  const artifactPath = path.resolve(
    path.dirname(artifactsPath),
    reference.ref.path,
  );
  return artifactReaders[reference.ref.kind](artifactPath, {
    expectedKind: reference.ref.kind,
    expectedNamespace: artifactsNamespace,
    expectedSha256: reference.ref.sha256,
  });
}

function artifactFromInlineItem(
  artifactsEnvelope: ArtifactsEnvelopeResource,
  item: Exclude<ArtifactsArtifactReference, { ref: { path: string } }>,
): ImportArtifactEnvelope {
  const artifact = artifactEnvelopeTypes[item.kind].new({
    metadata: {
      name: artifactsEnvelope.metadata.name,
      namespace: artifactsEnvelope.metadata.namespace,
    },
    spec: item.spec,
  });
  const records: Record<string, unknown> = {};

  for (const [recordKey, recordItem] of Object.entries(artifact.spec.records)) {
    if (
      typeof recordItem === "object" &&
      recordItem !== null &&
      !Array.isArray(recordItem) &&
      "ref" in recordItem
    ) {
      throw new Error(
        `Inline Artifacts ${item.kind} record ${recordKey} cannot use ref.`,
      );
    }

    // A record is an envelope (ADR 0034): its validated metadata is passed on
    // whole (ADR 0040), and the spec is validated against the full entity spec for
    // PUT/POST or a partial for PATCH (a partial update sets only some fields).
    const envelope = recordItem as {
      metadata?: { action?: "PUT" | "PATCH" | "POST" };
      spec: unknown;
    };
    const specSchema = artifactRecordSpecs[item.kind];
    const schema =
      envelope.metadata?.action === "PATCH" && specSchema instanceof z.ZodObject
        ? z.strictObject(specSchema.shape).partial()
        : specSchema;
    const result = schema.safeParse(envelope.spec);
    if (!result.success) {
      throw new Error(
        `Inline Artifacts ${item.kind} record ${recordKey} is malformed at ${firstIssuePath(result.error)}.`,
      );
    }
    records[recordKey] = {
      metadata: { ...envelope.metadata, name: recordKey },
      spec: envelope.spec,
    };
  }

  return {
    ...artifact,
    spec: {
      ...artifact.spec,
      records,
    },
  };
}

async function artifactFromArtifactsItem(
  artifactsPath: string,
  artifactsEnvelope: ArtifactsEnvelopeResource,
  item: ArtifactsArtifactReference,
): Promise<ImportArtifactEnvelope> {
  if ("ref" in item) {
    return readArtifactReference(
      artifactsPath,
      artifactsEnvelope.metadata.namespace,
      item,
    );
  }

  return artifactFromInlineItem(artifactsEnvelope, item);
}

async function artifactRecordSources(
  artifactsPath: string,
  artifactsNamespace: string,
  item: ArtifactsArtifactReference,
): Promise<Record<string, string>> {
  // Inline records have no per-record file — they live in the Artifacts file.
  if (!("ref" in item)) {
    const artifactsAbsolute = path.resolve(artifactsPath);
    const inlineRecords = (item.spec as { records?: Record<string, unknown> })
      .records;
    const inlineSources: Record<string, string> = {};
    for (const recordKey of Object.keys(inlineRecords ?? {})) {
      inlineSources[recordKey] = artifactsAbsolute;
    }
    return inlineSources;
  }

  const artifactPath = path.resolve(path.dirname(artifactsPath), item.ref.path);
  const rawArtifact = (await artifactEnvelopeTypes[item.ref.kind].read(
    artifactPath,
    {
      raw: true,
      expectedKind: item.ref.kind,
      expectedNamespace: artifactsNamespace,
      expectedSha256: item.ref.sha256,
    },
  )) as { spec: { records: Record<string, unknown> } };
  const artifactDirectory = path.dirname(artifactPath);
  const sources: Record<string, string> = {};
  for (const [recordKey, recordItem] of Object.entries(
    rawArtifact.spec.records,
  )) {
    const recordRefPath =
      typeof recordItem === "object" &&
      recordItem !== null &&
      "ref" in recordItem &&
      typeof (recordItem as { ref?: { path?: unknown } }).ref?.path === "string"
        ? (recordItem as { ref: { path: string } }).ref.path
        : undefined;
    // Externalized record → its own file; inline-in-artifact record → the
    // artifact file that holds it.
    sources[recordKey] =
      recordRefPath === undefined
        ? artifactPath
        : path.resolve(artifactDirectory, recordRefPath);
  }
  return sources;
}

async function resolveArtifactsReferences(
  artifactsPath: string,
  artifactsEnvelope: ArtifactsEnvelopeResource,
  options: { includeKinds?: readonly ImportArtifactKind[] } = {},
): Promise<ArtifactsEnvelope> {
  // Read every referenced artifact concurrently (large files parse on worker
  // threads); the result keeps the sorted reference order.
  const artifacts: InlineArtifactsArtifact[] = await Promise.all(
    sortedArtifactReferences(artifactsEnvelope, options.includeKinds).map(
      async (artifactReference) => {
        const [artifact, recordSources] = await Promise.all([
          artifactFromArtifactsItem(
            artifactsPath,
            artifactsEnvelope,
            artifactReference,
          ),
          artifactRecordSources(
            artifactsPath,
            artifactsEnvelope.metadata.namespace,
            artifactReference,
          ),
        ]);
        return { kind: artifact.kind, spec: artifact.spec, recordSources };
      },
    ),
  );

  return {
    ...artifactsEnvelope,
    spec: {
      ...artifactsEnvelope.spec,
      artifacts,
    },
  };
}

async function readArtifactsEnvelope(
  filePath: string,
  options: ArtifactsReadOptions & { raw: true },
): Promise<ArtifactsEnvelopeResource>;
async function readArtifactsEnvelope(
  filePath: string,
  options?: ArtifactsReadOptions & { raw?: false },
): Promise<ArtifactsEnvelope>;
async function readArtifactsEnvelope(
  filePath: string,
  options: ArtifactsReadOptions = {},
): Promise<ArtifactsEnvelopeResource | ArtifactsEnvelope> {
  const artifactsEnvelope = await readArtifactsFile(filePath, options);
  if (options.raw === true) {
    return artifactsEnvelope;
  }
  return resolveArtifactsReferences(filePath, artifactsEnvelope, {
    includeKinds: options.includeKinds,
  });
}

/** Hash only the transformed artifact graph; operator corrections are a separate audit input.
 * Record refs are verified through canonical IO a bounded number at a time, so
 * streamed geometry never needs to be materialized as one resolved collection.
 * Artifacts are read a bounded number at a time; the digest is taken in
 * reference order.
 */
async function integrityDigest(filePath: string): Promise<string> {
  const envelope = await readArtifactsEnvelope(filePath, { raw: true });
  const parts = await mapInOrder(
    envelope.spec.artifacts,
    ARTIFACTS_IN_FLIGHT,
    async (item): Promise<string[]> => {
      if (!("ref" in item)) return [];
      const artifactPath = path.resolve(path.dirname(filePath), item.ref.path);
      // The chunk is read and parsed once: the typed read parses that text, and
      // the digest is of those bytes.
      const file = await readYamlDocumentFile(artifactPath, item.ref.kind);
      const artifact = (await withPreReadYamlDocumentFile(
        artifactPath,
        file,
        () =>
          artifactEnvelopeTypes[item.ref.kind].read(artifactPath, {
            raw: true,
            expectedKind: item.ref.kind,
            expectedNamespace: envelope.metadata.namespace,
            expectedSha256: item.ref.sha256,
          }),
      )) as { spec: { records: Record<string, unknown> } };
      const artifactDigest = `sha256:${yamlDigest(file.contents)}`;
      const recordRefs = Object.entries(artifact.spec.records).flatMap(
        ([key, value]) =>
          typeof value === "object" && value !== null && "ref" in value
            ? [
                {
                  key,
                  ref: (
                    value as {
                      ref: { path: string; kind: string; sha256?: string };
                    }
                  ).ref,
                },
              ]
            : [],
      );
      const recordDigests = await mapInOrder(
        recordRefs,
        RECORD_REFS_IN_FLIGHT,
        async ({ key, ref }) => {
          const io = (
            RECORD_ENVELOPES as unknown as Record<
              string,
              {
                read: (
                  ref: unknown,
                  options: unknown,
                ) => Promise<{ metadata: { name: string } }>;
              }
            >
          )[ref.kind];
          if (io === undefined)
            throw new Error(
              `No canonical IO for artifact record kind ${ref.kind}`,
            );
          const record = await io.read(ref, {
            relativeTo: artifactPath,
            expectedNamespace: envelope.metadata.namespace,
          });
          if (record.metadata.name !== key)
            throw new Error(
              `Artifact record metadata.name does not match ${key}: ${artifactPath}`,
            );
          return readYamlDocumentDigest(
            path.resolve(path.dirname(artifactPath), ref.path),
            ref.kind,
          );
        },
      );
      return [artifactDigest, ...recordDigests];
    },
  );
  const hash = createHash("sha256");
  hash.update(await readYamlDocumentDigest(filePath, "Artifacts"));
  for (const digest of parts.flat()) hash.update(digest);
  return hash.digest("hex");
}

// Artifacts whose chunk files are read and verified at once.
const ARTIFACTS_IN_FLIGHT = 4;

// Record ref files one artifact verifies at once.
const RECORD_REFS_IN_FLIGHT = 16;

/** Map `items` with at most `limit` calls pending; results keep input order. */
async function mapInOrder<T, R>(
  items: readonly T[],
  limit: number,
  map: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await map(items[index]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, lane),
  );
  return results;
}

export const Artifacts = {
  kind: "Artifacts",
  schema,
  new: newArtifacts,
  read: readArtifactsEnvelope,
  integrityDigest,
  digest(filePath: string): Promise<string> {
    return readYamlDocumentDigest(filePath, "Artifacts");
  },
  async write(
    directory: string,
    envelope: ArtifactsEnvelopeResource,
  ): Promise<{ path: string }> {
    // Chunk files are validated in order and serialized concurrently (large
    // documents serialize on worker threads), a bounded number at a time; the
    // references keep their order.
    const artifactReferences: Promise<ArtifactsArtifactReference>[] = [];
    let chunkWrites = 0;

    // Each artifact kind is written as a collection (records inline), split into
    // chunk files of at most ARTIFACT_RECORDS_PER_FILE records so no single file
    // grows unbounded. All chunks of a kind are listed as refs; the read side
    // merges same-kind refs, so chunking is transparent to consumers. (Records
    // are NOT one-file-per-row — that rule is for the ledger, not artifacts.)
    for (const artifactItem of envelope.spec.artifacts) {
      if ("ref" in artifactItem) {
        artifactReferences.push(Promise.resolve(artifactItem));
        continue;
      }

      const recordEntries = Object.entries(
        artifactItem.spec.records as Record<string, unknown>,
      );
      const chunkCount = Math.max(
        1,
        Math.ceil(recordEntries.length / ARTIFACT_RECORDS_PER_FILE),
      );
      for (let index = 0; index < chunkCount; index += 1) {
        const chunkRecords = Object.fromEntries(
          recordEntries.slice(
            index * ARTIFACT_RECORDS_PER_FILE,
            (index + 1) * ARTIFACT_RECORDS_PER_FILE,
          ),
        );
        const artifact = artifactEnvelopeTypes[artifactItem.kind].new({
          metadata: {
            name:
              chunkCount === 1
                ? envelope.metadata.name
                : `${envelope.metadata.name}-${index}`,
            namespace: envelope.metadata.namespace,
          },
          spec:
            index === 0
              ? { ...artifactItem.spec, records: chunkRecords }
              : { records: chunkRecords },
        });
        const kind = artifactItem.kind;
        const reference = artifactEnvelopeTypes[kind]
          .write(directory, artifact)
          .then((written): ArtifactsArtifactReference => ({
            ref: {
              path: path.basename(written.path),
              kind,
              sha256: written.sha256,
            },
          }));
        // Settled by the Promise.all below; this only marks an early failure handled.
        reference.catch(() => undefined);
        artifactReferences.push(reference);
        chunkWrites += 1;
        if (chunkWrites % ARTIFACT_CHUNKS_IN_FLIGHT === 0)
          await Promise.all(artifactReferences);
      }
    }

    return writeArtifactsFile(directory, {
      ...envelope,
      spec: {
        ...envelope.spec,
        artifacts: await Promise.all(artifactReferences),
      },
    });
  },
};
