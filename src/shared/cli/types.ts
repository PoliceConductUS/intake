import type { Command } from "commander";

export type CommandResult = {
  exitCode: number;
  stdout?: string;
  stderr?: string;
};

export type CliCommandDependencies = {
  /** `data reset --no-acquire`: use a cached successful call result as it is. */
  keepCachedCallResults?: boolean;
  /**
   * `data reset`: the command is one step of a reset, which hashes each
   * source's acquired input and digests its Artifacts once, when transform
   * records them (owner, 2026-12-22).
   */
  insideReset?: true;
  runImportArtifactsCommand?: (
    artifactsRef: string,
    dependencies?: { dryImport?: boolean },
  ) => Promise<CommandResult>;
  runReplayDatabaseMutationsCommand?: (
    databaseMutationsRef: string,
  ) => Promise<CommandResult>;
  setResult(result: CommandResult): void;
};

export type RegisterCliCommand = (
  command: Command,
  dependencies: CliCommandDependencies,
) => void | Promise<void>;
