import { setTimeout as sleep } from "node:timers/promises";
import {
  createServiceClients,
  type ServiceClients,
} from "../shared/services/index.js";
import {
  createPersonNameReader,
  type PersonNameReader,
} from "../shared/names/person-name-reader.js";
import { intakeVersion } from "./intake-version.js";
import { createCallCache } from "./state/call-cache/index.js";

/**
 * The service clients of one command (ADR 0039): their call results and files
 * are kept under `namespace`, and each outcome names `commandId`.
 */
export function buildServiceClients(input: {
  workspace: string;
  namespace: string;
  commandId: string;
  env: Record<string, string | undefined>;
  keepCachedCallResults?: boolean;
  logger?: { info(message: string): void };
}): ServiceClients {
  return createServiceClients({
    cache: createCallCache({
      rootDir: input.workspace,
      namespace: input.namespace,
      keepSucceeded: input.keepCachedCallResults,
    }),
    commandId: input.commandId,
    intakeVersion,
    now: () => new Date(),
    sleep: async (milliseconds) => {
      await sleep(milliseconds);
    },
    fetch,
    env: input.env,
    logger: input.logger,
  });
}

/**
 * The reader that asks AI which persons a text names, with its saved answers.
 * It is not one of `ServiceClients`, because sources get those.
 */
export function buildPersonNameReader(input: {
  workspace: string;
  namespace: string;
  commandId: string;
  env: Record<string, string | undefined>;
  logger: { info(message: string): void };
}): PersonNameReader {
  return createPersonNameReader({
    cache: createCallCache({
      rootDir: input.workspace,
      namespace: input.namespace,
    }),
    inference: buildServiceClients(input).claudeCode,
    commandId: input.commandId,
    intakeVersion,
    now: () => new Date(),
    logger: input.logger,
  });
}
