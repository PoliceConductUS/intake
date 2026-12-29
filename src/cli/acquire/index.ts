import { recordCompletedAcquisition } from "./acquisition-completion.js";
import { cp, access } from "node:fs/promises";
import path from "node:path";
import { Command } from "commander";
import {
  createCommandDirectory,
  intakeWorkspace,
} from "../command-directory.js";
import type {
  CliCommandDependencies,
  CommandResult,
  RegisterCliCommand,
} from "../../shared/cli/types.js";
import type {
  AcquireDataContext,
  AcquireDeps,
  SourceAcquire,
} from "../transform/source-transform.js";
import { defaultDatabaseClientFactory } from "../database/index.js";
import { createAcquireDataContext } from "./acquire-data-context.js";
import { createSourceNameToCanonicalIdLedger } from "../state/source-name-to-canonical-id/index.js";
import {
  findSourceAcquire,
  loadSourceAcquire,
} from "../transform/load-source-module.js";
import { sourceStateDir } from "../transform/state.js";
import { matchSourceIds } from "../source-glob.js";
import {
  readCommandPointer,
  writeCommandPointer,
} from "../state/command-pointer.js";
import { acquireFromLocal } from "./acquire-from-local.js";
import { withParameterStoreSecrets } from "../parameter-store-env.js";
import { buildServiceClients } from "../service-clients.js";
import { requireNoSkips } from "../../shared/services/client-base.js";
import {
  createCommandLog,
  recordCommandError,
  type IntakeLog,
  type TerminalStream,
} from "../../logging.js";

type AcquireSourceDeps = {
  sourcesRoot: string;
  env: Record<string, string | undefined>;
  workspace: string;
  state: string;
  loadSourceAcquire: typeof loadSourceAcquire;
  createCommandDirectory: typeof createCommandDirectory;
  data: AcquireDataContext;
  terminal: TerminalStream | false;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

export async function acquireSource(
  sourceId: string,
  deps: AcquireSourceDeps,
): Promise<CommandResult> {
  let acquire: SourceAcquire;
  try {
    acquire = await deps.loadSourceAcquire(sourceId, deps.sourcesRoot);
  } catch (error) {
    return { exitCode: 1, stderr: `${errorMessage(error)}\n` };
  }

  let log: IntakeLog | undefined;
  try {
    const pointer = await readCommandPointer(deps.state, "acquire");
    const command = await deps.createCommandDirectory(deps.env, {
      namespace: sourceId,
      args: ["acquire", sourceId],
    });
    const outputDir = command.outputDirectory;
    log = createCommandLog(command, deps.env, deps.terminal);
    const clients = buildServiceClients({
      workspace: deps.workspace,
      namespace: sourceId,
      commandId: command.commandName,
      env: deps.env,
      logger: log.logger,
    });

    if (pointer.resume) {
      const resumeDir = path.join(deps.workspace, pointer.resume);
      if (await pathExists(resumeDir)) {
        log.logger.info(
          `${sourceId}: resuming the previous acquire from ${pointer.resume}. ` +
            `To start fresh instead, delete that folder (or the "resume" key in ` +
            `${path.join(deps.state, "acquire.yaml")}) and re-run.`,
        );
        await cp(resumeDir, outputDir, { recursive: true });
      }
    }

    const outputRelative = path.relative(deps.workspace, outputDir);
    await writeCommandPointer(deps.state, "acquire", {
      ...pointer,
      resume: outputRelative,
    });

    const acquireDeps: AcquireDeps = {
      sourceDir: outputDir,
      previousSourceDirs: [...new Set([pointer.resume, pointer.latest])]
        .filter((value): value is string => value !== undefined)
        .map((value) => path.join(deps.workspace, value)),
      state: deps.state,
      env: deps.env,
      data: deps.data,
      logger: log.logger,
      clients,
    };
    await acquire(acquireDeps);

    requireNoSkips(sourceId, clients.skips());

    await writeCommandPointer(deps.state, "acquire", {
      latest: outputRelative,
    });
    await recordCompletedAcquisition(outputDir);
    return { exitCode: 0 };
  } catch (error) {
    if (log !== undefined) recordCommandError(log.logger, error);
    return { exitCode: 1, stderr: `${errorMessage(error)}\n` };
  } finally {
    log?.close();
  }
}

export const registerAcquireCommand: RegisterCliCommand = (
  program: Command,
  dependencies: CliCommandDependencies,
): void => {
  program
    .command("acquire")
    .description(
      "Run the acquire (download/scrape) phase of every source folder matching " +
        "<glob>, writing raw inputs (html/csv/json, no transforms) into a fresh " +
        "command's <source>/output/ for a later `intake data transform`. " +
        "Only sources that export an acquire function are supported; with " +
        "--from-local, a source that exports only a transform is also accepted.",
    )
    .argument(
      "[glob]",
      "glob matching source folder name(s) under sources/ — quote it, e.g. 'com/site/my/mnitservices/post-license-search'; defaults to all sources",
      "*",
    )
    .option(
      "--from-local <path...>",
      "acquire a single source from local file(s), folder(s), or glob(s) and run " +
        "its acquisition module when present — copies them into the source's command " +
        "output so `intake data transform` consumes them like any acquired input",
    )
    .addHelpText(
      "after",
      "\nRun `intake sources` to list which sources support acquire.",
    )
    .action(
      async (
        glob: string,
        options: { fromLocal?: string[] },
      ): Promise<void> => {
        // API keys live in Parameter Store, not in a local file.
        const env = withParameterStoreSecrets(process.env);
        const sourcesRoot = path.join(process.cwd(), "sources");
        try {
          const workspace = intakeWorkspace(env);
          const sourceIds = await matchSourceIds(
            sourcesRoot,
            glob,
            options.fromLocal ? ["acquire", "transform"] : ["acquire"],
          );
          if (sourceIds.length === 0) {
            dependencies.setResult({
              exitCode: 1,
              stderr: `No source folder under sources/ matches "${glob}".\n`,
            });
            return;
          }

          if (options.fromLocal !== undefined) {
            if (sourceIds.length !== 1) {
              dependencies.setResult({
                exitCode: 1,
                stderr: `--from-local stages one source; "${glob}" matched ${sourceIds.length} (${sourceIds.join(", ")}).\n`,
              });
              return;
            }
          }
          const databaseUrl = env.DATABASE_URL;
          const client =
            databaseUrl !== undefined && databaseUrl.trim().length > 0
              ? defaultDatabaseClientFactory(databaseUrl)
              : undefined;
          if (client !== undefined) await client.connect();
          const ledger = createSourceNameToCanonicalIdLedger({
            rootDir: workspace,
          });
          const noDatabase: AcquireDataContext = {
            agencies: () => {
              throw new Error(
                "DATABASE_URL is required for acquire data access (agencies).",
              );
            },
            agencyNamesInState: () => {
              throw new Error(
                "DATABASE_URL is required for acquire data access (agencyNamesInState).",
              );
            },
          };
          let stdout = "";
          try {
            for (const sourceId of sourceIds) {
              // The data context is bound to the calling source's namespace so the
              // agency source ids it hands back are that namespace's own (ADR 0023).
              const data: AcquireDataContext =
                client !== undefined
                  ? createAcquireDataContext(client, ledger, sourceId)
                  : noDatabase;
              if (options.fromLocal !== undefined) {
                await acquireFromLocal(sourceId, options.fromLocal, {
                  env,
                  workspace,
                  state: await sourceStateDir(env, sourceId),
                  cwd: process.cwd(),
                  createCommandDirectory,
                  writeCommandPointer,
                  terminal: process.stderr,
                  data,
                  acquire: await findSourceAcquire(sourceId, sourcesRoot),
                });
                continue;
              }
              const result = await acquireSource(sourceId, {
                sourcesRoot,
                env,
                workspace,
                state: await sourceStateDir(env, sourceId),
                loadSourceAcquire,
                createCommandDirectory,
                data,
                terminal: process.stderr,
              });
              if (result.exitCode !== 0) {
                dependencies.setResult({
                  exitCode: result.exitCode,
                  stderr: `${result.stderr ?? ""}intake data acquire failed on source ${sourceId}\n`,
                });
                return;
              }
              stdout += result.stdout ?? "";
            }
            dependencies.setResult({
              exitCode: 0,
              ...(stdout === "" ? {} : { stdout }),
            });
          } finally {
            if (client !== undefined) await client.end();
          }
        } catch (error) {
          dependencies.setResult({
            exitCode: 1,
            stderr: `${errorMessage(error)}\n`,
          });
        }
      },
    );
};
