import { importArtifacts, type ImportArtifactsResult } from "./config.js";
import { formatDatabaseMutationCountLines } from "./io/DatabaseMutationCounts.js";
import type { DatabaseMutationsEnvelope } from "./io/DatabaseMutations.js";
import {
  createCommandLog,
  recordCommandError,
  type IntakeLog,
} from "../../../logging.js";
import { createCommandDirectory } from "../../command-directory.js";
import { Artifacts } from "../../../shared/io/index.js";
import type { CommandResult } from "../../../shared/cli/types.js";
import { formatServiceSkips } from "../../../shared/services/client-base.js";

// The import phase is not its own CLI command: `data generate` calls this
// directly (dry) to diff a source's Artifacts into a DatabaseMutations delta.
export async function runImportArtifactsCommand(
  artifactsRef: string,
  dependencies: {
    importArtifacts?: (input: {
      artifactsPath: string;
      logger?: IntakeLog["logger"];
      dryImport?: boolean;
      env?: Record<string, string | undefined>;
      commandDirectory?: string;
      commandName?: string;
      keepCachedCallResults?: boolean;
      insideReset?: true;
    }) => Promise<ImportArtifactsResult>;
    env?: Record<string, string | undefined>;
    terminal?: { write(text: string): unknown } | false;
    dryImport?: boolean;
    keepCachedCallResults?: boolean;
    insideReset?: true;
    args?: readonly string[];
    now?: Date;
    createCommandName?: () => string;
  } = {},
): Promise<
  CommandResult & {
    databaseMutations?: DatabaseMutationsEnvelope;
    databaseMutationsPath?: string;
    serviceSkips?: string[];
  }
> {
  const env = dependencies.env ?? process.env;
  let command;
  try {
    const { namespace } = (await Artifacts.read(artifactsRef, { raw: true }))
      .metadata;
    command = await createCommandDirectory(env, {
      now: dependencies.now,
      createCommandName: dependencies.createCommandName,
      namespace,
      // The import is not its own command (ADR 0035): `data generate` calls this
      // and passes explicit args. This default names that caller for the audit
      // trail when a programmatic caller omits them.
      args: dependencies.args ?? ["data", "generate", artifactsRef],
    });
  } catch (error) {
    return {
      exitCode: 1,
      stderr: `${error instanceof Error ? error.message : String(error)}\n`,
    };
  }
  const { logger, logPath, close } = createCommandLog(
    command,
    env,
    dependencies.terminal ?? process.stdout,
  );
  try {
    logger.info(`Writing logs to ${logPath}`);
    logger.info(`Log level: ${env.LOG_LEVEL ?? "info"}`);
    logger.info(`Importing artifacts: ${artifactsRef}`);
    if (dependencies.dryImport === true) {
      logger.info(
        "Dry run: DatabaseMutations envelope will be created without database create/read/update.",
      );
    }
    logger.info({ artifactsPath: artifactsRef }, "Artifacts import started.");

    const result = await (dependencies.importArtifacts ?? importArtifacts)({
      artifactsPath: artifactsRef,
      logger,
      dryImport: dependencies.dryImport,
      env,
      commandDirectory: command.outputDirectory,
      commandName: command.commandName,
      keepCachedCallResults: dependencies.keepCachedCallResults,
      insideReset: dependencies.insideReset,
    });

    if (!result.ok) throw result.error;

    logger.info(
      {
        artifactsPath: artifactsRef,
        databaseMutations: result.counts.mutations,
        recordsByEntityType: result.counts.recordsByEntityType,
      },
      "Artifacts import succeeded.",
    );

    const serviceSkips = formatServiceSkips(result.serviceSkips);
    return {
      exitCode: 0,
      databaseMutations: result.databaseMutations,
      databaseMutationsPath: result.databaseMutationsPath,
      serviceSkips,
      stdout: [
        dependencies.dryImport === true
          ? "Created DatabaseMutations envelope. Database apply skipped."
          : "Imported artifact database records.",
        ...formatDatabaseMutationCountLines(result.counts),
        ...serviceSkips,
        "",
      ].join("\n"),
    };
  } catch (error) {
    recordCommandError(logger, error);
    return {
      exitCode: 1,
      stderr: `${error instanceof Error ? error.message : String(error)}\n`,
    };
  } finally {
    close();
  }
}
