import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import type { CliCommandDependencies } from "../../shared/cli/types.js";
import { approveGraph } from "./approve.js";

const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../supabase/migrations", import.meta.url),
);

export function registerCliCommand(
  program: Command,
  dependencies: CliCommandDependencies,
) {
  program
    .command("graph")
    .description("Approve the foreign-key graph the refresh walks.")
    .command("approve")
    .description(
      "Write a migration that makes meta.approved_edge equal meta.check_graph(), built from this branch's migrations in a throwaway database.",
    )
    .action(async () => {
      try {
        const { migrationPath, nonEdges } = await approveGraph({
          migrationsDir: MIGRATIONS_DIR,
          now: new Date(),
        });
        const result =
          migrationPath === null
            ? "No change: meta.approved_edge equals meta.check_graph().\n"
            : `Wrote ${path.relative(process.cwd(), migrationPath)}.\n`;
        dependencies.setResult({
          exitCode: 0,
          stdout: `${result}Foreign keys that are not edges:\n${nonEdges
            .map((name) => `  ${name}\n`)
            .join("")}`,
        });
      } catch (error) {
        dependencies.setResult({
          exitCode: 1,
          stderr: `${error instanceof Error ? error.message : String(error)}\n`,
        });
      }
    });
}
