import { IdentityRestoration } from "../../shared/io/IdentityRestoration.js";
import { InvalidArgumentError, type Command } from "commander";
import path from "node:path";
import {
  appendExcludedRecord,
  type ExcludedRecord,
} from "../../shared/io/excluded-records.js";
import { importTypeMetadata } from "../../shared/io/import-type-metadata.js";
import { loadSourceProduces } from "../transform/load-source-module.js";
import { sourceStateDir } from "../transform/state.js";
import type {
  CliCommandDependencies,
  CommandResult,
} from "../../shared/cli/types.js";
import {
  defaultDatabaseClientFactory,
  type DatabaseClient,
} from "../database/index.js";
import {
  applyPending,
  assertAtHead,
  status,
  verify,
  generateIdentityRestorationEntry,
} from "./chain.js";
import {
  generateOneSource,
  orderedSourceIds,
  transformOneSource,
} from "./source-pipeline.js";
import { registerAcquireCommand } from "../acquire/index.js";
import { resetData } from "./reset.js";
import { intakeWorkspace } from "../command-directory.js";
import { NoAcquiredInputError } from "../transform/index.js";
import { withParameterStoreSecrets } from "../parameter-store-env.js";

const consoleLogger = {
  info: (message: string) => process.stderr.write(`${message}\n`),
};

function errorResult(error: unknown): CommandResult {
  return {
    exitCode: 1,
    stderr: `${error instanceof Error ? error.message : String(error)}\n`,
  };
}

async function withClient<T>(
  run: (client: DatabaseClient) => Promise<T>,
): Promise<T> {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for data.");
  }
  const client = defaultDatabaseClientFactory(databaseUrl);
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

// The ordered, replayable data-mutation chain (ADR 0033): generate the next entry
// from a run's dry envelope, then apply/roll back like schema migrations.
export function registerCliCommand(
  program: Command,
  dependencies: CliCommandDependencies,
): void {
  const group = program
    .command("data")
    .description(
      "The data pipeline (ADR 0033/0034): acquire → transform → generate → up.",
    );

  group
    .command("restore-identity")
    .description(
      "Append a guarded restoration of an established canonical ID; review the event, then run data up.",
    )
    .argument("<namespace>", "source namespace")
    .argument("<kind>", "singular entity kind")
    .argument("<source-name>", "exact source-local identity")
    .requiredOption(
      "--expected-current-id <id>",
      "erroneous canonical ID currently assigned",
    )
    .requiredOption("--original-id <id>", "established original canonical ID")
    .requiredOption(
      "--reason <reason>",
      "why the established ID must be restored",
    )
    .requiredOption(
      "--evidence <evidence>",
      "evidence establishing the original ID",
    )
    .action(
      async (
        namespace: string,
        kind: string,
        sourceName: string,
        options: {
          expectedCurrentId: string;
          originalId: string;
          reason: string;
          evidence: string;
        },
      ) => {
        try {
          const event = IdentityRestoration.new({
            metadata: { name: "restore-identity", namespace },
            spec: { entityKind: kind, sourceName, ...options },
          });
          const result = await withClient((client) =>
            generateIdentityRestorationEntry(client, event),
          );
          dependencies.setResult({
            exitCode: 0,
            stdout: `data: appended identity restoration ${result.version}: ${result.written}\nReview this event before running data up.\n`,
          });
        } catch (error) {
          dependencies.setResult(errorResult(error));
        }
      },
    );

  // acquire → transform → generate → up: the phases, in order. acquire lives in its
  // own module; the rest are below.
  registerAcquireCommand(group, dependencies);

  group
    .command("exclude")
    .description(
      "Exclude a source record and its dependents on the next transform.",
    )
    .argument("<source>", "source id under sources/")
    .argument("<kind>", "singular record kind, such as Agency")
    .argument("<source-id>", "source-local record identity")
    .requiredOption(
      "--reason <reason>",
      'written for a reader: what was left out and why, in plain words. When a licensing authority names the source, its page shows it verbatim as "Explicitly excluded <Kind>: <reason>"; otherwise it is only in the log',
    )
    .option(
      "--when <json>",
      "exclude only while these source field values match",
      (value: string) => {
        try {
          return JSON.parse(value);
        } catch {
          throw new InvalidArgumentError("--when must contain valid JSON.");
        }
      },
    )
    .option("--replace", "replace an existing exclusion for this exact record")
    .action(
      async (
        source: string,
        kind: string,
        sourceId: string,
        options: {
          reason: string;
          when?: ExcludedRecord["when"];
          replace?: boolean;
        },
      ) => {
        try {
          const sourcesRoot = path.join(process.cwd(), "sources");
          const produces = await loadSourceProduces(source, sourcesRoot);
          if (
            !produces.some(
              (artifact) => importTypeMetadata[artifact].recordKind === kind,
            )
          )
            throw new Error(
              `Source ${source} does not produce record kind ${kind}. Use the singular record kind, such as Agency.`,
            );
          const file = await appendExcludedRecord(
            await sourceStateDir(process.env, source),
            {
              kind,
              key: sourceId,
              reason: options.reason,
              ...(options.when === undefined ? {} : { when: options.when }),
            },
            { replace: options.replace },
          );
          dependencies.setResult({
            exitCode: 0,
            stdout: `Excluded ${source}/${kind}/${sourceId}: ${options.reason}\nSaved to ${file}\nRegenerate artifacts to apply this exclusion and its dependent-record cascade:\nnpm run cli -- data transform ${source}\nnpm run cli -- data generate ${source}\n`,
          });
        } catch (error) {
          dependencies.setResult(errorResult(error));
        }
      },
    );

  group
    .command("reset")
    .description(
      "Reset the configured database to current migrations and rebuild from sources, preserving IDs, slugs, and manual records.",
    )
    .option("--no-acquire", "reuse existing acquired files without downloading")
    .action(async (options: { acquire: boolean }): Promise<void> => {
      // Each phase of the reset is a data command that takes its own API keys
      // from Parameter Store when a client first needs one.
      dependencies.setResult(
        await resetData(options, {
          env: process.env,
          terminal: process.stderr,
        }),
      );
    });

  group
    .command("transform")
    .description(
      "Produce a source's Artifacts from its latest acquired input, or the one --acquisition names (no chain, no apply). With no <source>, transforms every source in dependency order, skipping any not yet acquired.",
    )
    .argument("[source]", "source id under sources/; omit to transform all")
    .option(
      "--acquisition <folder>",
      "read this completed acquisition, written as in acquire.yaml (command/<run>/<source>/output); the latest one stays the latest",
    )
    .action(
      async (
        source: string | undefined,
        options: { acquisition?: string },
      ): Promise<void> => {
        try {
          if (source === undefined && options.acquisition !== undefined)
            throw new Error("--acquisition needs a source.");
          if (source !== undefined) {
            const result = await transformOneSource(
              source,
              process.env,
              process.stderr,
              undefined,
              options.acquisition,
              { insideReset: dependencies.insideReset },
            );
            dependencies.setResult(
              "error" in result
                ? result.error
                : {
                    exitCode: 0,
                    stdout: `data: transformed ${source} → ${result.artifactsPath}\n`,
                  },
            );
            return;
          }
          // No source given: transform every source in dependency order. Only a
          // source with no acquired input is skipped; every other error fails the run.
          intakeWorkspace(process.env);
          const transformed: string[] = [];
          const skipped: string[] = [];
          const errored: string[] = [];
          for (const id of await orderedSourceIds()) {
            consoleLogger.info(`${id}: transform`);
            let result;
            try {
              result = await transformOneSource(
                id,
                process.env,
                process.stderr,
              );
            } catch (error) {
              if (error instanceof NoAcquiredInputError) skipped.push(id);
              else
                errored.push(
                  `${id} (${error instanceof Error ? error.message.trim() : String(error)})`,
                );
              continue;
            }
            if ("error" in result) {
              errored.push(
                `${id} (${result.error.stderr?.trim() ?? "failed"})`,
              );
              continue;
            }
            transformed.push(id);
            consoleLogger.info(`  transformed ${id}`);
          }
          const summary =
            `data: transformed ${transformed.length} source(s):\n` +
            transformed.map((id) => `  + ${id}`).join("\n") +
            (skipped.length > 0
              ? `\nskipped ${skipped.length} source(s) with no acquired input: ${skipped.join(", ")}`
              : "") +
            (errored.length > 0 ? `\nerrored: ${errored.join(", ")}` : "") +
            "\n";
          dependencies.setResult(
            errored.length > 0
              ? { exitCode: 1, stderr: summary }
              : { exitCode: 0, stdout: summary },
          );
        } catch (error) {
          dependencies.setResult(errorResult(error));
        }
      },
    );

  group
    .command("generate")
    .description(
      "Write the next migration: diff a source's transform Artifacts against the database at head and append the delta to the chain. Does not apply it — run `data up` for that.",
    )
    .argument("<source>", "source id under sources/")
    .action(async (source: string): Promise<void> => {
      try {
        await withClient((client) => assertAtHead(client));
        const result = await generateOneSource(
          source,
          withParameterStoreSecrets(process.env),
          dependencies.keepCachedCallResults,
          { insideReset: dependencies.insideReset },
        );
        dependencies.setResult(
          "error" in result
            ? result.error
            : {
                exitCode: 0,
                stdout:
                  (result.version === undefined
                    ? `data: ${source} — empty diff, nothing appended.\n`
                    : `data: appended ${result.version} (${result.mutationCount} mutations).\n`) +
                  result.serviceSkips.map((line) => `${line}\n`).join(""),
              },
        );
      } catch (error) {
        dependencies.setResult(errorResult(error));
      }
    });

  group
    .command("up")
    .description("Apply pending chain entries in order.")
    .option("--to <version>", "apply through this version, then stop")
    .action(async (options: { to?: string }): Promise<void> => {
      try {
        const applied = await withClient(async (client) => {
          const result = await applyPending(client, {
            to: options.to,
            logger: consoleLogger,
          });
          return result;
        });
        dependencies.setResult({
          exitCode: 0,
          stdout:
            applied.length === 0
              ? "data: up to date.\n"
              : `data: applied ${applied.length} ${applied.length === 1 ? "entry" : "entries"}: ${applied
                  .map((entry) => entry.version)
                  .join(", ")}.\n`,
        });
      } catch (error) {
        dependencies.setResult(errorResult(error));
      }
    });

  group
    .command("status")
    .description("Show applied vs pending chain entries.")
    .action(async (): Promise<void> => {
      try {
        const rows = await withClient((client) => status(client));
        const lines = rows.map(
          (row) => `${row.applied ? "[x]" : "[ ]"} ${row.fileName}`,
        );
        dependencies.setResult({
          exitCode: 0,
          stdout: `${
            lines.length === 0 ? "data: no entries" : lines.join("\n")
          }\n`,
        });
      } catch (error) {
        dependencies.setResult(errorResult(error));
      }
    });

  group
    .command("verify")
    .description("Recompute checksums of applied entries; fail on any drift.")
    .action(async (): Promise<void> => {
      try {
        const drift = await withClient((client) => verify(client));
        dependencies.setResult(
          drift.length === 0
            ? {
                exitCode: 0,
                stdout: "data: all applied entries verify.\n",
              }
            : {
                exitCode: 1,
                stderr: `data: checksum drift on applied entries: ${drift.join(", ")}.\n`,
              },
        );
      } catch (error) {
        dependencies.setResult(errorResult(error));
      }
    });

  group
    .command("update")
    .description(
      "Update the database from all sources: for each source in dependency order, transform → generate → up, appending and applying only the deltas (never deletes). On a blank/externally-migrated database this authors the genesis chain; on an existing one it applies whatever each source's acquired data has changed.",
    )
    .action(async (): Promise<void> => {
      try {
        const env = withParameterStoreSecrets(process.env);
        const serviceSkips: string[] = [];
        const done: string[] = [];
        // An empty diff is a legitimate no-op (a source unchanged since it was last
        // applied, or one with no acquired input); an error is a broken source. They
        // must not be conflated — an update that hides an errored source behind a
        // green exit defeats the reconstruction gate.
        const emptyDiff: string[] = [];
        const errored: string[] = [];
        for (const source of await orderedSourceIds()) {
          consoleLogger.info(`${source}: transform`);
          const transformed = await transformOneSource(
            source,
            process.env,
            process.stderr,
          );
          if ("error" in transformed) {
            errored.push(
              `${source} (transform: ${transformed.error.stderr?.trim() ?? "failed"})`,
            );
            consoleLogger.info(
              `  ${source} errored: ${transformed.error.stderr?.trim() ?? "transform failed"}`,
            );
            continue;
          }
          await withClient((client) => assertAtHead(client));
          const generated = await generateOneSource(source, env);
          if ("error" in generated) {
            errored.push(
              `${source} (generate: ${generated.error.stderr?.trim() ?? "failed"})`,
            );
            continue;
          }
          serviceSkips.push(
            ...generated.serviceSkips.map((line) => `${source}: ${line}`),
          );
          if (generated.version === undefined) {
            emptyDiff.push(source);
            continue;
          }
          await withClient((client) =>
            applyPending(client, { logger: consoleLogger }),
          );
          done.push(`${generated.version} ${source}`);
        }
        const total = done.length + emptyDiff.length + errored.length;
        const summary =
          `data update: ${total} source(s) — ${done.length} appended, ` +
          `${emptyDiff.length} already up to date` +
          (errored.length > 0 ? `, ${errored.length} errored` : "") +
          ".\n" +
          (done.length > 0
            ? `appended:\n${done.map((entry) => `  + ${entry}`).join("\n")}\n`
            : "") +
          (emptyDiff.length > 0
            ? `already up to date (no change): ${emptyDiff.join(", ")}\n`
            : "") +
          (errored.length > 0 ? `errored: ${errored.join(", ")}\n` : "") +
          serviceSkips.map((line) => `${line}\n`).join("");
        // Any errored source fails the whole update loud (non-zero); empty diffs
        // are fine.
        dependencies.setResult(
          errored.length > 0
            ? { exitCode: 1, stderr: summary }
            : { exitCode: 0, stdout: summary },
        );
      } catch (error) {
        dependencies.setResult(errorResult(error));
      }
    });
}
