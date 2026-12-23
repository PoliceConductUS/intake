import path from "node:path";
import { importTypeMetadata } from "../../shared/io/import-type-metadata.js";
import {
  recordedTransformArtifactsPath,
  beginTransform,
} from "../state/transform-completion.js";
import type { CommandResult } from "../../shared/cli/types.js";
import { intakeWorkspace } from "../command-directory.js";
import {
  buildTransformSourceDeps,
  sourceInputDir,
  sourceInputPaths,
  transformSource,
} from "../transform/index.js";
import {
  assertValidSourceId,
  loadSourceProduces,
  loadSourceStandalone,
} from "../transform/load-source-module.js";
import { planSourceOrder } from "../transform/source-order.js";
import { matchSourceIds } from "../source-glob.js";
import { runImportArtifactsCommand } from "../import/artifacts/index.js";
import { retainedAcquiredInputs } from "./acquired-inputs.js";
import { generateEntry } from "./chain.js";
import type { ImportArtifactKind } from "../../shared/io/index.js";
import type { TerminalStream } from "../../logging.js";
import { sourceStatePath } from "../../shared/workspace-layout.js";

const SOURCES_ROOT = path.join(process.cwd(), "sources");

/**
 * `data transform <source>`: run a source's transform.ts against its latest acquired input, or
 * against `acquisition`, to produce and write its Artifacts (no chain, no apply). Returns the
 * Artifacts path. `acquisition` is a completed one, written as in `acquire.yaml`
 * (`command/<run>/<source>/output`); it does not become the latest.
 */
export async function transformOneSource(
  sourceId: string,
  env: Record<string, string | undefined>,
  terminal: TerminalStream | false = false,
  kinds?: readonly ImportArtifactKind[],
  acquisition?: string,
): Promise<{ artifactsPath: string } | { error: CommandResult }> {
  assertValidSourceId(sourceId);
  const workspace = intakeWorkspace(env);
  // Refused before beginTransform, so the last transform stays usable.
  if (acquisition !== undefined)
    await assertRetainedAcquisition(workspace, sourceId, acquisition);
  await beginTransform(sourceStatePath(workspace, sourceId));
  const standalone = await loadSourceStandalone(sourceId, SOURCES_ROOT);
  // The command log opens after the paths are listed, because the command's
  // arguments name them; the lines are held until then.
  const leftOut: string[] = [];
  const paths = standalone
    ? []
    : await sourceInputPaths(
        await sourceInputDir(workspace, sourceId, acquisition),
        { info: (message) => leftOut.push(message) },
      );
  const deps = await buildTransformSourceDeps(sourceId, paths, env, {
    commandArgs: ["data", "transform", sourceId, ...paths],
    terminal,
    acquisition,
  });
  const makeWorkspace = deps.makeWorkspace;
  deps.makeWorkspace = async (e) => {
    const command = await makeWorkspace(e);
    for (const message of leftOut) command.logger.info(message);
    return command;
  };
  if (kinds !== undefined) {
    const recordKinds = new Set<string>(
      kinds.map((kind) => importTypeMetadata[kind].recordKind),
    );
    const loadExclusions = deps.loadExcludedRecords;
    deps.loadExcludedRecords = async (state) =>
      new Map(
        [...(await loadExclusions(state))].filter(([, record]) =>
          recordKinds.has(record.kind),
        ),
      );
    const load = deps.loadSourceModule;
    deps.loadSourceModule = async (...args) => {
      const transform = await load(...args);
      return async (input) => {
        const manifest = await transform(input);
        return {
          ...manifest,
          artifacts: manifest.artifacts.filter((artifact) =>
            kinds.includes(artifact.kind),
          ),
        };
      };
    };
  }
  return transformSource(sourceId, paths, { standalone }, deps);
}

async function assertRetainedAcquisition(
  workspace: string,
  sourceId: string,
  acquisition: string,
): Promise<void> {
  if (await loadSourceStandalone(sourceId, SOURCES_ROOT))
    throw new Error(
      `${sourceId} has no acquisitions, so --acquisition cannot be used.`,
    );
  const retained = await retainedAcquiredInputs(workspace, sourceId);
  if (!retained.includes(acquisition))
    throw new Error(
      `${acquisition} is not a completed acquisition of ${sourceId}. Completed:\n${retained.join("\n")}`,
    );
}

/**
 * `data generate <source>`: import the source's latest transform Artifacts against the
 * database at head (a dry import → DatabaseMutations delta) and append it as the next
 * chain entry. Returns the appended entry, or a zero-mutation result for an empty diff.
 */
export async function generateOneSource(
  sourceId: string,
  env: Record<string, string | undefined>,
  keepCachedCallResults?: boolean,
): Promise<
  | { version?: string; mutationCount: number; serviceSkips: string[] }
  | { error: CommandResult }
> {
  const workspace = intakeWorkspace(env);
  let artifactsPath: string;
  try {
    // The import's first stage checks this transform's record
    // (requireTransformCompletion): its input and Artifacts; checking here
    // too would read every artifact file twice more.
    artifactsPath = await recordedTransformArtifactsPath(workspace, sourceId);
  } catch (error) {
    return {
      error: {
        exitCode: 1,
        stderr: `${error instanceof Error ? error.message : String(error)}\n`,
      },
    };
  }
  const importResult = await runImportArtifactsCommand(artifactsPath, {
    dryImport: true,
    keepCachedCallResults,
    env,
    terminal: false,
    args: ["data", "generate", sourceId],
  });
  if (importResult.exitCode !== 0) {
    return { error: importResult };
  }
  if (importResult.databaseMutations === undefined) {
    return {
      error: {
        exitCode: 1,
        stderr: "Import completed without its DatabaseMutations output.\n",
      },
    };
  }
  return {
    ...(await generateEntry(importResult.databaseMutations)),
    serviceSkips: importResult.serviceSkips ?? [],
  };
}

/**
 * Every automatic source that produces something, in dependency order (ADR 0021) — the order
 * `update` walks, transforming/generating/applying each so a producer is applied
 * before a consumer transforms against it.
 */
export async function orderedSourceIds(): Promise<string[]> {
  const ids = await matchSourceIds(SOURCES_ROOT, "*", ["transform"]);
  const sources = await Promise.all(
    ids.map(async (id) => ({
      id,
      produces: await loadSourceProduces(id, SOURCES_ROOT),
      standalone: await loadSourceStandalone(id, SOURCES_ROOT),
    })),
  );
  return planSourceOrder(sources.filter((source) => !source.standalone)).order;
}
