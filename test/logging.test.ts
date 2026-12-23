import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { withParameterStoreSecrets } from "../src/cli/parameter-store-env.js";
import {
  createCommandLog,
  recordCommandError,
  watchCommandLogs,
} from "../src/logging.js";
import { readLogRecords } from "./cli/command-log.js";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function openLog() {
  const commandDirectory = await mkdtemp(path.join(tmpdir(), "intake-log-"));
  const log = createCommandLog(
    { commandDirectory, commandName: "abc" },
    {},
    false,
  );
  cleanups.push(() => rm(commandDirectory, { recursive: true }));
  cleanups.push(() => log.close());
  return log;
}

function fakeProcess() {
  const proc = Object.assign(new EventEmitter(), {
    pid: 4242,
    killed: [] as [number, string][],
    kill(pid: number, signal: string) {
      proc.killed.push([pid, signal]);
      return true;
    },
  });
  watchCommandLogs(proc);
  return proc;
}

describe("a command log", () => {
  it("takes no record after it is closed", async () => {
    const log = await openLog();
    log.logger.info("before");
    log.close();
    log.logger.info("after");

    expect(
      (await readLogRecords(log.logPath)).map((record) => record.msg),
    ).toEqual(["before"]);
  });
});

describe("secret values in a command log", () => {
  it("replaces each Parameter Store value the command has read with [redacted], in the file and on the terminal", async () => {
    const stored: Record<string, string> = {
      "/policeconduct/secrets/SERPAPI_KEY": "serp-key-4f1c",
      "/policeconduct/secrets/SEARCH_CONSOLE_CREDENTIALS":
        '{"private_key":"line one\nline two"}',
      "/policeconduct/secrets/YOUTUBE_API_KEY": "youtube-key-never-read",
    };
    const env = withParameterStoreSecrets({}, (name) => stored[name]!);
    const key = env.SERPAPI_KEY!;
    const credentials = env.SEARCH_CONSOLE_CREDENTIALS!;
    const commandDirectory = await mkdtemp(path.join(tmpdir(), "intake-log-"));
    cleanups.push(() => rm(commandDirectory, { recursive: true }));
    const printed: string[] = [];
    const log = createCommandLog(
      { commandDirectory, commandName: "abc" },
      {},
      { write: (text) => printed.push(text) },
    );
    cleanups.push(() => log.close());

    log.logger.info(`search: GET https://serpapi.com/search?api_key=${key}`);
    log.logger.info(`credentials ${credentials}`);
    log.logger.info("not read: youtube-key-never-read");
    recordCommandError(
      log.logger,
      new Error(`HTTP 401 for https://serpapi.com/search?api_key=${key}`),
    );

    expect(printed).toEqual([
      "search: GET https://serpapi.com/search?api_key=[redacted]\n",
      "credentials [redacted]\n",
      "not read: youtube-key-never-read\n",
    ]);
    const text = await readFile(log.logPath, "utf8");
    expect(text).not.toContain(key);
    expect(text).not.toContain("line one");
    const records = await readLogRecords(log.logPath);
    expect(records.map((record) => record.msg)).toEqual([
      "search: GET https://serpapi.com/search?api_key=[redacted]",
      "credentials [redacted]",
      "not read: youtube-key-never-read",
      undefined,
    ]);
    expect(records.at(-1)).toMatchObject({
      level: 50,
      error: {
        message: "HTTP 401 for https://serpapi.com/search?api_key=[redacted]",
        stack: expect.stringContaining("api_key=[redacted]"),
      },
    });
  });
});

describe("watchCommandLogs", () => {
  it("records the exit code in each log still open when the process exits", async () => {
    const proc = fakeProcess();
    const open = await openLog();
    const closed = await openLog();
    closed.close();

    proc.emit("exit", 13);

    const records = await readLogRecords(open.logPath);
    expect(records.at(-1)).toMatchObject({ level: 50, exitCode: 13 });
    expect(records.at(-1)).not.toHaveProperty("msg");
    expect(await readLogRecords(closed.logPath)).toEqual([]);
  });

  it.each(["SIGINT", "SIGTERM"])(
    "records %s, then ends the process with that signal",
    async (signal) => {
      const proc = fakeProcess();
      const log = await openLog();

      proc.emit(signal);

      expect((await readLogRecords(log.logPath)).at(-1)).toMatchObject({
        level: 50,
        signal,
      });
      expect(proc.listenerCount(signal)).toBe(0);
      expect(proc.killed).toEqual([[4242, signal]]);
    },
  );

  it("records an uncaught error with its message, stack and origin", async () => {
    const proc = fakeProcess();
    const log = await openLog();

    proc.emit(
      "uncaughtExceptionMonitor",
      new Error("lost connection"),
      "unhandledRejection",
    );

    const last = (await readLogRecords(log.logPath)).at(-1);
    expect(last).toMatchObject({
      level: 50,
      origin: "unhandledRejection",
      error: { type: "Error", message: "lost connection" },
    });
    expect(last).not.toHaveProperty("msg");
    expect((last!.error as { stack: string }).stack).toContain(
      "lost connection",
    );
  });

  it("writes one final record: a log ended by an uncaught error takes no exit record", async () => {
    const proc = fakeProcess();
    const log = await openLog();

    proc.emit(
      "uncaughtExceptionMonitor",
      new Error("boom"),
      "uncaughtException",
    );
    proc.emit("exit", 1);

    const records = await readLogRecords(log.logPath);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ origin: "uncaughtException" });
  });
});
