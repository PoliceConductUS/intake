import { attachExclusionEvidence } from "./exclusion-annotations.js";
import {
  beginTransform,
  completeTransform,
  snapshotInput,
} from "../state/transform-completion.js";
import { intakeWorkspace } from "../command-directory.js";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  Artifacts,
  excludedRecordKey,
  loadExcludedRecords,
} from "../../shared/io/index.js";
import type { ExcludedRecords } from "../../shared/io/index.js";
import { createCommandDirectory } from "../command-directory.js";
import type { CommandResult } from "../../shared/cli/types.js";
import { buildArtifactsEnvelope } from "./source-transform.js";
import type { SourceManifest } from "./source-transform.js";
import {
  assertValidSourceId,
  loadSourceModule,
  loadSourceProduces,
  loadSourceStandalone,
} from "./load-source-module.js";
import { defaultDatabaseClientFactory } from "../database/index.js";
import { createSourceNameToCanonicalIdLedger } from "../state/source-name-to-canonical-id/index.js";
import { createTransformDataContext } from "./personnel-resolver.js";
import type { TransformStateFile } from "./arrest-officers.js";
import {
  buildPersonNameReader,
  buildSourceCallCache,
} from "../service-clients.js";
import { intakeVersion } from "../intake-version.js";
import type { ImportArtifactKind } from "../../shared/io/index.js";
import { importTypeMetadata } from "../../shared/io/import-type-metadata.js";
import { readXlsx } from "./read-xlsx.js";
import { sourceStateDir } from "./state.js";
import {
  excludeManifestRecords,
  cascadeExcludedRecord,
  filterManifestRecords,
  selectActiveExcludedRecords,
} from "./exclude-records.js";
import { createEmitSink } from "./emit-sink.js";
import { accountingTotals } from "./accounting.js";
import type { EmitRefItem, EmitSink } from "./emit-sink.js";
import { readCommandPointer } from "../state/command-pointer.js";
import {
  createCommandLog,
  recordCommandError,
  type CommandLogger,
  type TerminalStream,
} from "../../logging.js";
import { sourceStatePath } from "../../shared/workspace-layout.js";

type TransformSourceDeps = {
  sourcesRoot: string;
  env: Record<string, string | undefined>;
  produces: readonly ImportArtifactKind[];
  loadSourceModule: typeof loadSourceModule;
  readXlsx: typeof readXlsx;
  state: string;
  digest: (paths: string[]) => Promise<string>;
  makeWorkspace: (env: Record<string, string | undefined>) => Promise<{
    outputDirectory: string;
    commandId: string;
    logger: CommandLogger;
    close(): void;
  }>;
  createEmitSink: (workspaceDir: string, namespace: string) => EmitSink;
  loadExcludedRecords: (stateDir: string) => Promise<ExcludedRecords>;
  writeEnvelope: (
    directory: string,
    sourceId: string,
    digest: string,
    manifest: SourceManifest,
    refItems: EmitRefItem[],
  ) => Promise<{ path: string }>;
  beginCompletion: () => Promise<void>;
  complete: (artifactsPath: string) => Promise<void>;
};

/**
 * Derives a deterministic, content-based digest from the input paths. Each
 * path's file bytes are hashed independently, the resulting per-file hashes
 * are sorted, and the sorted hashes are concatenated and hashed again. This
 * makes the digest depend only on the *set* of file contents involved: it is
 * independent of path names and of the order the paths were given, so an
 * updated snapshot at the same path yields a different digest, and identical
 * content at a different path yields the same digest.
 */
async function digestOfPaths(paths: readonly string[]): Promise<string> {
  const fileHashes = await Promise.all(
    paths.map(async (p) => {
      const bytes = await readFile(p);
      return createHash("sha256").update(bytes).digest("hex");
    }),
  );
  fileHashes.sort();
  const combined = createHash("sha256");
  for (const fileHash of fileHashes) combined.update(fileHash);
  return combined.digest("hex").slice(0, 16);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class NoAcquiredInputError extends Error {}

export async function sourceInputDir(
  workspace: string,
  sourceId: string,
  acquisition?: string,
): Promise<string> {
  if (acquisition !== undefined) return path.join(workspace, acquisition);
  // Without a named acquisition, a source's inputs are its latest acquire output — there is no fallback. A
  // source that has never been acquired cannot run; acquire it first, either by
  // running its module (`intake data acquire <source-id>`) or from local files
  // (`intake data acquire <source-id> --from-local <path>`).
  const { latest } = await readCommandPointer(
    sourceStatePath(workspace, sourceId),
    "acquire",
  );
  if (latest === undefined) {
    throw new NoAcquiredInputError(
      `${sourceId} has no acquired input. Run \`intake data acquire ${sourceId}\` ` +
        `(or \`intake data acquire ${sourceId} --from-local <path>\`) before running it.`,
    );
  }
  return path.join(workspace, latest);
}

export async function sourceInputPaths(
  inputDir: string,
  logger: { info(message: string): void },
): Promise<string[]> {
  const collect = async (dir: string): Promise<string[]> => {
    const files: string[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.name.startsWith(".")) {
        logger.info(`${inputDir}: left out dotfile ${full}`);
        continue;
      }
      if (entry.isDirectory()) files.push(...(await collect(full)));
      else if (entry.isFile()) files.push(full);
      else throw new Error(`Unsupported source input entry: ${full}`);
    }
    return files;
  };
  return (await collect(inputDir)).sort();
}

/**
 * The transform phase (`data transform`): run a source's transform.ts to produce its
 * Artifacts and write the envelope, resolving against the live database as needed —
 * but stop before the import. Returns the written Artifacts path, or a command-error
 * result. The import (diff → chain) is the separate `data generate` phase.
 */
export async function transformSource(
  sourceId: string,
  paths: string[],
  options: { standalone?: boolean },
  deps: TransformSourceDeps,
): Promise<{ artifactsPath: string } | { error: CommandResult }> {
  assertValidSourceId(sourceId);
  await deps.beginCompletion();
  // A standalone (manual curation) source reads its records from state, not input
  // paths, so it runs with none; every other source requires at least one path.
  if (paths.length === 0 && options.standalone !== true) {
    return {
      error: {
        exitCode: 1,
        stderr: "intake data transform requires at least one path\n",
      },
    };
  }

  let transform;
  try {
    transform = await deps.loadSourceModule(sourceId, deps.sourcesRoot);
  } catch (error) {
    return { error: { exitCode: 1, stderr: `${errorMessage(error)}\n` } };
  }

  let logger: CommandLogger | undefined;
  let closeLog: (() => void) | undefined;
  try {
    const excludedRecords = await deps.loadExcludedRecords(deps.state);
    const command = await deps.makeWorkspace(deps.env);
    const workspace = command.outputDirectory;
    logger = command.logger;
    closeLog = command.close;
    const sink = deps.createEmitSink(workspace, sourceId);
    const streamedExclusions = new Set<string>();
    const streamedMatches = new Set<string>();
    const streamedKinds = new Set<ImportArtifactKind>();
    const databaseUrl = deps.env.DATABASE_URL;
    const dbClient =
      databaseUrl !== undefined && databaseUrl.trim().length > 0
        ? defaultDatabaseClientFactory(databaseUrl)
        : undefined;
    if (dbClient !== undefined) await dbClient.connect();
    let manifest;
    // The files of the run that the data context made, for the source's state
    // folder; they are written once the run's Artifacts are.
    let stateFiles: TransformStateFile[] = [];
    try {
      const data =
        dbClient !== undefined
          ? (() => {
              const cache = buildSourceCallCache({
                workspace: intakeWorkspace(deps.env),
                namespace: sourceId,
              });
              return createTransformDataContext({
                client: dbClient,
                ledger: createSourceNameToCanonicalIdLedger({
                  rootDir: intakeWorkspace(deps.env),
                }),
                namespace: sourceId,
                readNames: buildPersonNameReader({
                  workspace: intakeWorkspace(deps.env),
                  namespace: sourceId,
                  cache,
                  commandId: command.commandId,
                  env: deps.env,
                  logger,
                }),
                logger,
                cache,
                commandId: command.commandId,
                intakeVersion,
                now: () => new Date(),
              });
            })()
          : undefined;
      manifest = await transform({
        validationDate: new Date(),
        paths,
        readXlsx: deps.readXlsx,
        state: deps.state,
        emit: async (kind, key, spec) => {
          await sink.emit(kind, key, spec);
          const artifactKind = kind as ImportArtifactKind;
          streamedKinds.add(artifactKind);
          const identity = excludedRecordKey(
            importTypeMetadata[artifactKind].recordKind,
            key,
          );
          const configured = excludedRecords.get(identity);
          if (configured === undefined) return;
          streamedMatches.add(identity);
          const candidate: SourceManifest = {
            artifacts: [{ kind: artifactKind, records: { [key]: { spec } } }],
            accounting: [],
          };
          const rule = selectActiveExcludedRecords(
            candidate,
            new Map([[identity, configured]]),
          ).get(identity);
          if (rule !== undefined) streamedExclusions.add(identity);
        },
        env: deps.env,
        data,
        logger,
      });
      stateFiles = data?.stateFiles() ?? [];
    } finally {
      if (dbClient !== undefined) await dbClient.end();
    }
    const totals = accountingTotals(sourceId, manifest.accounting);
    // Apply excluded.yaml at Artifacts generation (with FK cascade) so an
    // excluded record never enters the Artifacts — the import then sees a clean
    // envelope and needs no exclusion of its own.
    const inlineExclusions = selectActiveExcludedRecords(
      manifest,
      excludedRecords,
    );
    const activeExclusions = new Map(
      [...excludedRecords].filter(
        ([identity]) =>
          inlineExclusions.has(identity) || streamedExclusions.has(identity),
      ),
    );
    const annotatedManifest = attachExclusionEvidence(
      manifest,
      activeExclusions,
      sourceId,
    );
    for (const [identity, exclusion] of excludedRecords) {
      if (
        !streamedMatches.has(identity) &&
        !manifest.artifacts.some(
          (artifact) =>
            importTypeMetadata[artifact.kind].recordKind === exclusion.kind &&
            Object.hasOwn(artifact.records, exclusion.key),
        )
      )
        logger.info(
          `${sourceId}: the exclusion of ${exclusion.kind} ${exclusion.key} matched no record`,
        );
    }
    const { removedKeys } = excludeManifestRecords(
      annotatedManifest,
      activeExclusions,
    );
    if (activeExclusions.size > 0) {
      let changed = true;
      while (changed) {
        changed = false;
        for await (const record of sink.records()) {
          if (
            cascadeExcludedRecord(
              record.kind,
              record.key,
              record.spec,
              removedKeys,
            )
          )
            changed = true;
        }
        for (const artifact of manifest.artifacts) {
          for (const [key, record] of Object.entries(artifact.records)) {
            if (
              cascadeExcludedRecord(
                artifact.kind,
                key,
                record.spec,
                removedKeys,
              )
            )
              changed = true;
          }
        }
      }
    }
    const { manifest: filteredManifest, removed } = filterManifestRecords(
      annotatedManifest,
      removedKeys,
    );
    const digest = await deps.digest(paths);
    const refItems = await sink.flush((kind, key) => {
      const recordKind = importTypeMetadata[kind].recordKind;
      if (!removedKeys.get(recordKind)?.has(key)) return true;
      removed[recordKind] = (removed[recordKind] ?? 0) + 1;
      return false;
    });
    for (const exclusion of activeExclusions.values()) {
      if (
        streamedExclusions.has(
          excludedRecordKey(exclusion.kind, exclusion.key),
        ) ||
        manifest.artifacts.some(
          (artifact) =>
            importTypeMetadata[artifact.kind].recordKind === exclusion.kind &&
            Object.hasOwn(artifact.records, exclusion.key),
        )
      ) {
        logger.info(
          `${sourceId}: excluded ${exclusion.kind} ${exclusion.key}: ${exclusion.reason}`,
        );
      }
    }
    if (Object.keys(removed).length > 0) {
      logger.info(
        `${sourceId}: exclusion totals (including dependents): ${Object.entries(
          removed,
        )
          .map(([kind, count]) => `${kind}=${count}`)
          .join(", ")}`,
      );
    }
    // Emitted kinds (manifest + sink) must be declared: produces drives run
    // ordering (ADR 0021), so undeclared drift would mis-order consumers.
    const declared = new Set<string>(deps.produces);
    const emitted = new Set<string>([
      ...manifest.artifacts.map((artifact) => artifact.kind),
      ...streamedKinds,
      ...refItems.map((item) => item.ref.kind),
    ]);
    const undeclared = [...emitted].filter((kind) => !declared.has(kind));
    if (undeclared.length > 0) {
      throw new Error(
        `Source ${sourceId} emitted undeclared kind(s): ${undeclared.join(", ")}`,
      );
    }
    const { path: artifactsPath } = await deps.writeEnvelope(
      workspace,
      sourceId,
      digest,
      filteredManifest,
      refItems,
    );
    for (const { name, content } of stateFiles)
      await writeFile(path.join(deps.state, name), content, "utf8");
    await deps.complete(artifactsPath);
    logger.info(totals);
    return { artifactsPath };
  } catch (error) {
    if (logger !== undefined) recordCommandError(logger, error);
    return { error: { exitCode: 1, stderr: `${errorMessage(error)}\n` } };
  } finally {
    closeLog?.();
  }
}

/**
 * Build the per-source dependency bundle the transform phase reaches through.
 * Shared so `data transform`'s wiring lives in one place.
 */
export async function buildTransformSourceDeps(
  sourceId: string,
  paths: string[],
  env: Record<string, string | undefined>,
  options: {
    commandArgs: string[];
    terminal: TerminalStream | false;
    acquisition?: string;
  },
): Promise<TransformSourceDeps> {
  assertValidSourceId(sourceId);
  const sourcesRoot = path.join(process.cwd(), "sources");
  const state = await sourceStateDir(env, sourceId);
  const standalone = await loadSourceStandalone(sourceId, sourcesRoot);
  let input: Awaited<ReturnType<typeof snapshotInput>>;

  return {
    sourcesRoot,
    env,
    beginCompletion: async () => {
      await beginTransform(state);
      input = await snapshotInput(
        intakeWorkspace(env),
        state,
        standalone,
        options.acquisition,
      );
      if (input !== null) {
        // transformOneSource already logged each dotfile of this folder.
        const acquiredPaths = await sourceInputPaths(input.directory, {
          info: () => {},
        });
        if (
          JSON.stringify(acquiredPaths.map((p) => path.resolve(p)).sort()) !==
          JSON.stringify(paths.map((p) => path.resolve(p)).sort())
        )
          throw new Error(
            "Transform paths must exactly match the completed acquired snapshot.",
          );
      }
    },
    complete: async (artifactsPath) =>
      completeTransform(state, artifactsPath, input),
    produces: await loadSourceProduces(sourceId, sourcesRoot),
    loadSourceModule,
    readXlsx,
    state,
    digest: digestOfPaths,
    makeWorkspace: async (e) => {
      const command = await createCommandDirectory(e, {
        namespace: sourceId,
        args: options.commandArgs,
      });
      const log = createCommandLog(command, e, options.terminal);
      return {
        outputDirectory: command.outputDirectory,
        commandId: command.commandName,
        logger: log.logger,
        close: log.close,
      };
    },
    createEmitSink,
    loadExcludedRecords,
    writeEnvelope: async (directory, id, digest, manifest, refItems) =>
      Artifacts.write(
        directory,
        buildArtifactsEnvelope(id, digest, manifest, refItems),
      ),
  };
}
