import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { parseDocument, stringify } from "yaml";
import { yamlDigest } from "../resource.js";

const PARSE_OPTIONS = { prettyErrors: false, uniqueKeys: false } as const;
// Every record is written in full. With aliases, an object shared by many
// records (such as one label) becomes anchors and aliases that the reader
// rejects past its alias limit.
const STRINGIFY_OPTIONS = { aliasDuplicateObjects: false } as const;

export function parseYamlDocument(
  filePath: string,
  contents: string,
  label: string,
): unknown {
  try {
    // uniqueKeys: false — the yaml duplicate-key check is O(n^2) per map, and
    // artifact/envelope files are single maps of thousands of generated,
    // digest-validated record keys, so the check is redundant and dominates parse
    // time. Disabling it is the top import-perf win (see profiling notes).
    const document = parseDocument(contents, PARSE_OPTIONS);
    if (document.errors.length > 0) {
      throw document.errors[0];
    }
    return document.toJSON();
  } catch (error) {
    throw malformed(filePath, label, error);
  }
}

function malformed(filePath: string, label: string, error: unknown): Error {
  const message = error instanceof Error ? `: ${error.message}` : "";
  return new Error(`${label} YAML is malformed: ${filePath}${message}`);
}

// Parsing and serializing YAML is CPU-bound and dominates a data reset:
// multi-megabyte artifact and mutation chunk files are read and written several
// times per source, and an import reads one small ledger file per record
// (millions for a large source), many at once. Every file is parsed on a worker
// thread, and a large document is serialized on one, with the same `yaml`
// package and options, so concurrent reads and writes use every core and produce
// the same values and the same text. A small document is serialized on the
// calling thread, where a worker round trip costs more than it saves.
const WORKER_THRESHOLD_NODES = 5000;

// The worker runs the `yaml` build this module imports, resolved from here, as
// plain JavaScript, so it needs no TypeScript loader.
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { parseDocument, stringify } = require(workerData.yamlPath);
parentPort.on("message", ({ operation, input }) => {
  try {
    if (operation === "parse") {
      const document = parseDocument(input, workerData.parseOptions);
      if (document.errors.length > 0) throw document.errors[0];
      parentPort.postMessage({ ok: true, value: document.toJSON() });
    } else {
      parentPort.postMessage({ ok: true, value: stringify(input, workerData.stringifyOptions) });
    }
  } catch (error) {
    parentPort.postMessage({
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    });
  }
});
`;

type Operation = "parse" | "stringify";
type Task = {
  operation: Operation;
  input: unknown;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};
type PoolWorker = { worker: Worker; task?: Task };

/** A fixed set of YAML worker threads; tasks run in submission order. */
class YamlWorkerPool {
  private readonly workers: PoolWorker[] = [];
  private readonly queue: Task[] = [];

  constructor(private readonly size: number) {}

  run(operation: Operation, input: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.queue.push({ operation, input, resolve, reject });
      this.dispatch();
    });
  }

  private dispatch(): void {
    while (this.queue.length > 0) {
      const idle =
        this.workers.find((entry) => entry.task === undefined) ??
        (this.workers.length < this.size ? this.spawn() : undefined);
      if (idle === undefined) return;
      const task = this.queue.shift()!;
      idle.task = task;
      // A busy worker keeps the process alive until its task settles; an idle
      // one never does.
      idle.worker.ref();
      try {
        idle.worker.postMessage({
          operation: task.operation,
          input: task.input,
        });
      } catch (error) {
        idle.task = undefined;
        idle.worker.unref();
        task.reject(error as Error);
      }
    }
  }

  private spawn(): PoolWorker {
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        yamlPath: createRequire(import.meta.url).resolve("yaml"),
        parseOptions: PARSE_OPTIONS,
        stringifyOptions: STRINGIFY_OPTIONS,
      },
    });
    const entry: PoolWorker = { worker };
    worker.unref();
    worker.on(
      "message",
      (message: { ok: boolean; value?: unknown; message?: string }) => {
        const task = entry.task!;
        entry.task = undefined;
        worker.unref();
        if (message.ok) task.resolve(message.value);
        else task.reject(new Error(message.message));
        this.dispatch();
      },
    );
    worker.on("error", (error: Error) => {
      this.workers.splice(this.workers.indexOf(entry), 1);
      const task = entry.task;
      entry.task = undefined;
      task?.reject(error);
      this.dispatch();
    });
    this.workers.push(entry);
    return entry;
  }
}

let pool: YamlWorkerPool | undefined;
function yamlWorkerPool(): YamlWorkerPool {
  pool ??= new YamlWorkerPool(Math.max(1, availableParallelism() - 1));
  return pool;
}

/** Whether `value` holds at least `limit` objects and array items; stops counting there. */
function hasAtLeastNodes(value: unknown, limit: number): boolean {
  let count = 0;
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null) continue;
    const children = Array.isArray(current) ? current : Object.values(current);
    count += children.length;
    if (count >= limit) return true;
    stack.push(...children);
  }
  return false;
}

async function parseYamlDocumentConcurrently(
  filePath: string,
  contents: string,
  label: string,
): Promise<unknown> {
  try {
    return await yamlWorkerPool().run("parse", contents);
  } catch (error) {
    throw malformed(filePath, label, error);
  }
}

type YamlDocumentFile = { contents: string; document: unknown };

// The file a caller has already read, served to `readYamlDocumentFile` for the
// same path while `fn` runs, so a typed reader parses the caller's text rather
// than reading the file again.
const preReadFile = new AsyncLocalStorage<{
  filePath: string;
  file: YamlDocumentFile;
}>();

export function withPreReadYamlDocumentFile<T>(
  filePath: string,
  file: YamlDocumentFile,
  fn: () => Promise<T>,
): Promise<T> {
  return preReadFile.run({ filePath, file }, fn);
}

export async function readYamlDocumentFile(
  filePath: string,
  label: string,
): Promise<YamlDocumentFile> {
  const preRead = preReadFile.getStore();
  if (preRead !== undefined && preRead.filePath === filePath) {
    return preRead.file;
  }
  let contents;
  try {
    contents = await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EISDIR") {
      throw new Error(`${label} is not a file: ${filePath}`, { cause: error });
    }
    throw new Error(`${label} is not readable: ${filePath}`, { cause: error });
  }

  return {
    contents,
    document: await parseYamlDocumentConcurrently(filePath, contents, label),
  };
}

/** The file-system error code behind a failed `readYamlDocumentFile`, if any. */
export function readErrorCode(error: unknown): string | undefined {
  const cause = error instanceof Error ? error.cause : undefined;
  return (cause as NodeJS.ErrnoException | undefined)?.code;
}

export async function writeYamlDocumentFile(
  filePath: string,
  value: unknown,
): Promise<string> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const contents = hasAtLeastNodes(value, WORKER_THRESHOLD_NODES)
    ? ((await yamlWorkerPool().run("stringify", value)) as string)
    : stringify(value, STRINGIFY_OPTIONS);
  await writeFile(filePath, contents, "utf8");
  return contents;
}

export async function readYamlDocumentDigest(
  filePath: string,
  label: string,
): Promise<string> {
  const { contents } = await readYamlDocumentFile(filePath, label);
  return `sha256:${yamlDigest(contents)}`;
}
