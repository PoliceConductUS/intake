import { recordCompletedAcquisition } from "./acquisition-completion.js";
import { glob, stat, cp, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { createCommandDirectory } from "../command-directory.js";
import { buildServiceClients } from "../service-clients.js";
import { requireNoSkips } from "../../shared/services/client-base.js";
import type {
  SourceAcquire,
  AcquireDataContext,
} from "../transform/source-transform.js";
import {
  readCommandPointer,
  writeCommandPointer,
} from "../state/command-pointer.js";
import {
  createCommandLog,
  recordCommandError,
  type TerminalStream,
} from "../../logging.js";

type CopyItem = { source: string; destinationRelative: string };

// A path carrying glob metacharacters is treated as a pattern to expand; one
// without them is a literal file/folder path (so a missing one is a typo).
function isGlob(pattern: string): boolean {
  return /[*?[\]{}]/.test(pattern);
}

type Logger = { info: (message: string) => void };

function unsupportedEntry(full: string): Error {
  return new Error(
    `--from-local: unsupported entry, neither a file nor a folder: ${full}`,
  );
}

// Recurse a directory into copy items, preserving each file's path relative to
// `base` and leaving out dotfiles (mirrors how transform collects source inputs).
async function collectDirectory(
  directory: string,
  base: string,
  logger: Logger,
): Promise<CopyItem[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const items: CopyItem[] = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.name.startsWith(".")) {
      logger.info(`--from-local: left out dotfile ${full}`);
      continue;
    }
    if (entry.isDirectory()) {
      items.push(...(await collectDirectory(full, base, logger)));
    } else if (entry.isFile()) {
      items.push({
        source: full,
        destinationRelative: path.relative(base, full),
      });
    } else {
      throw unsupportedEntry(full);
    }
  }
  return items;
}

/**
 * Resolve each `--from-local` argument — a file, a folder, or a glob — into a
 * flat copy plan. A file copies to its basename; a folder copies its files
 * preserving their structure beneath it; a glob expands (Node's built-in glob),
 * with file matches copied by basename and directory matches recursed. Fails
 * loud on an argument that matches nothing and on a destination-name collision,
 * so a mistyped path or two same-named inputs never silently drop data.
 */
export async function resolveLocalInputs(
  paths: readonly string[],
  cwd: string,
  logger: Logger,
): Promise<CopyItem[]> {
  const items: CopyItem[] = [];
  for (const argument of paths) {
    const absolute = path.resolve(cwd, argument);
    const info = await stat(absolute).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    });
    if (info?.isFile()) {
      items.push({
        source: absolute,
        destinationRelative: path.basename(absolute),
      });
      continue;
    }
    if (info?.isDirectory()) {
      items.push(...(await collectDirectory(absolute, absolute, logger)));
      continue;
    }
    if (info !== undefined) throw unsupportedEntry(absolute);
    // A plain path that does not exist is a typo, not a zero-match glob — say so.
    if (!isGlob(argument)) {
      throw new Error(`--from-local: no such file or folder: ${argument}`);
    }
    let matched = false;
    for await (const match of glob(argument, { cwd })) {
      matched = true;
      const matchAbsolute = path.resolve(cwd, match);
      const matchInfo = await stat(matchAbsolute);
      if (matchInfo.isFile()) {
        items.push({
          source: matchAbsolute,
          destinationRelative: path.basename(matchAbsolute),
        });
      } else if (matchInfo.isDirectory()) {
        items.push(
          ...(await collectDirectory(matchAbsolute, matchAbsolute, logger)),
        );
      } else {
        throw unsupportedEntry(matchAbsolute);
      }
    }
    if (!matched) {
      throw new Error(`--from-local: glob matched nothing: ${argument}`);
    }
  }
  if (items.length === 0) {
    throw new Error("--from-local resolved no input files.");
  }
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.destinationRelative)) {
      throw new Error(
        `--from-local inputs collide on destination name: ${item.destinationRelative}`,
      );
    }
    seen.add(item.destinationRelative);
  }
  return items;
}

export type AcquireFromLocalDeps = {
  env: Record<string, string | undefined>;
  workspace: string;
  state: string;
  cwd: string;
  createCommandDirectory: typeof createCommandDirectory;
  writeCommandPointer: typeof writeCommandPointer;
  acquire: SourceAcquire | undefined;
  data: AcquireDataContext;
  terminal: TerminalStream | false;
};

/**
 * Stage local files as a source's acquired inputs: copy the resolved file/folder/
 * glob into a fresh command's `<source-id>/output/`. Complete the source's
 * acquisition module when present before publishing the acquired snapshot.
 */
export async function acquireFromLocal(
  sourceId: string,
  paths: readonly string[],
  deps: AcquireFromLocalDeps,
): Promise<void> {
  const command = await deps.createCommandDirectory(deps.env, {
    namespace: sourceId,
    args: ["acquire", sourceId, "--from-local", ...paths],
  });
  const { outputDirectory, commandName } = command;
  const { logger, close } = createCommandLog(command, deps.env, deps.terminal);
  try {
    const items = await resolveLocalInputs(paths, deps.cwd, {
      info: (message) => logger.info(message),
    });
    for (const item of items) {
      const destination = path.join(outputDirectory, item.destinationRelative);
      await mkdir(path.dirname(destination), { recursive: true });
      await cp(item.source, destination);
    }
    const outputRelative = path.relative(deps.workspace, outputDirectory);
    const pointer = await readCommandPointer(deps.state, "acquire");
    await deps.writeCommandPointer(deps.state, "acquire", {
      ...pointer,
      resume: outputRelative,
    });
    if (deps.acquire !== undefined) {
      const clients = buildServiceClients({
        workspace: deps.workspace,
        namespace: sourceId,
        commandId: commandName,
        env: deps.env,
        logger,
      });
      await deps.acquire({
        sourceDir: outputDirectory,
        previousSourceDirs: [...new Set([pointer.resume, pointer.latest])]
          .filter((p): p is string => p !== undefined)
          .map((p) => path.join(deps.workspace, p)),
        state: deps.state,
        env: deps.env,
        data: deps.data,
        logger,
        clients,
      });
      requireNoSkips(sourceId, clients.skips());
    }
    await deps.writeCommandPointer(deps.state, "acquire", {
      latest: outputRelative,
    });
    await recordCompletedAcquisition(outputDirectory);
    logger.info(
      `${sourceId}: staged ${items.length} local input file(s) at ${outputRelative}`,
    );
  } catch (error) {
    recordCommandError(logger, error);
    throw error;
  } finally {
    close();
  }
}
