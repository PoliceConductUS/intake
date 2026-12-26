import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { zodProblems } from "../zod-problems.js";
import type { StoredBinaryFile } from "../io/BinaryFile.js";
import type { CallOutcome, CallRequest } from "../io/CallResult.js";
import {
  createServiceClientBase,
  type CallAttempt,
  type ClientDeps,
  type ItemFailure,
  type ServiceSkips,
} from "./client-base.js";

const execFileAsync = promisify(execFile);

export type CommandRunOptions = {
  /** The run is killed past this time and fails. No limit when absent. */
  timeoutMs?: number;
  /** Return what the program wrote to standard error after its output. */
  stderr?: true;
};

/** Runs a program and returns what it wrote to standard output. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  options?: CommandRunOptions,
) => Promise<string>;

/** A program run that was killed: past its time limit, by a signal, or for its output. */
export class ProgramRunFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProgramRunFailure";
  }
}

export type PdfToolVersions = { poppler: string; tesseract: string };

export type DocumentPage = {
  page: number;
  method: "text" | "ocr";
  text: string;
};
export type DocumentText = { pages: DocumentPage[] };

const MIN_TEXT_LAYER_CHARS = 40;

// An answer is read back with these. A saved answer, from an earlier command,
// of the wrong shape, not JSON, or the text of another page, makes the client
// read the PDF again once and save the fresh answer; a fresh answer that
// cannot be used stops the run (owner, 2026-12-21).
const pageCountSchema = z.object({ pages: z.number().int().nonnegative() });
const pageSchema = z.object({
  page: z.number().int().positive(),
  method: z.enum(["text", "ocr"]),
  text: z.string(),
});

/** A saved answer as read, or why it cannot be used. */
type Read<T> = { ok: true; value: T } | { ok: false; problem: string };

function readSaved<T>(
  schema: z.ZodType<T>,
  value: unknown,
  what: string,
): Read<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    return {
      ok: false,
      problem: `pdf-text: the ${what} cannot be read (${zodProblems(parsed.error)}).`,
    };
  return { ok: true, value: parsed.data };
}
// The header a federal court's filing system stamps on every page of a filed
// PDF, e.g. "Case 3:25-cv-03329-S-BN Document 3 Filed 12/04/25 Page 1 of 32
// PageID 5". A scanned complaint's text layer holds only this line, so it does
// not count toward MIN_TEXT_LAYER_CHARS.
const COURT_HEADER_STAMP = /^\s*case\b.*\bpage \d+ of \d+.*$/gim;
const OCR_DPI = 300;
const OCR_CONCURRENCY = 4;
// The time one run of a PDF program may take. A run past it is killed and is
// a failure of that file (cache-call-results-and-files, design section 4).
const PROGRAM_TIME_LIMIT_MS = 300_000;
const TOOLS = ["pdfinfo", "pdftotext", "pdftoppm", "tesseract"] as const;

/**
 * The text of a PDF, page by page: the embedded text layer where the page has
 * one (pdftotext), tesseract OCR of a 300-dpi render where it does not. Tools:
 * poppler (pdfinfo, pdftotext, pdftoppm) and tesseract, which `mise install`
 * provides (mise.toml).
 */
export async function extractDocumentText(
  pdfPath: string,
  run: CommandRunner = runCommand,
): Promise<DocumentText> {
  const pageCount = parsePageCount(await run("pdfinfo", [pdfPath]));
  const workDir = await imageDirectory();
  try {
    const pages: DocumentPage[] = [];
    for (let start = 1; start <= pageCount; start += OCR_CONCURRENCY) {
      const batch = Array.from(
        { length: Math.min(OCR_CONCURRENCY, pageCount - start + 1) },
        (_, offset) => start + offset,
      );
      pages.push(
        ...(await Promise.all(
          batch.map((page) => extractPage(pdfPath, page, workDir, run)),
        )),
      );
    }
    return { pages };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function imageDirectory(): Promise<string> {
  return mkdtemp(path.join(await realpath(tmpdir()), "pdf-text-"));
}

async function extractPage(
  pdfPath: string,
  page: number,
  workDir: string,
  run: CommandRunner,
): Promise<DocumentPage> {
  const range = ["-f", String(page), "-l", String(page)];
  const textLayer = await run("pdftotext", ["-layout", ...range, pdfPath, "-"]);
  if (!needsOcr(textLayer)) {
    return { page, method: "text", text: textLayer };
  }
  const imageStem = path.join(workDir, `page-${page}`);
  await run("pdftoppm", [
    "-r",
    String(OCR_DPI),
    "-png",
    "-singlefile",
    ...range,
    pdfPath,
    imageStem,
  ]);
  const text = await run("tesseract", [`${imageStem}.png`, "stdout"]);
  return { page, method: "ocr", text };
}

export function needsOcr(textLayer: string): boolean {
  return (
    textLayer.replace(COURT_HEADER_STAMP, "").replace(/\s+/g, "").length <
    MIN_TEXT_LAYER_CHARS
  );
}

export function parsePageCount(pdfinfoOutput: string): number {
  const match = pdfinfoOutput.match(/^Pages:\s+(\d+)\s*$/m);
  if (match === null) {
    throw new Error("pdfinfo did not report a page count");
  }
  return Number(match[1]);
}

export async function runCommand(
  command: string,
  args: readonly string[],
  options: CommandRunOptions = {},
): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync(command, [...args], {
      maxBuffer: 64 * 1024 * 1024,
      ...(options.timeoutMs === undefined
        ? {}
        : { timeout: options.timeoutMs, killSignal: "SIGKILL" as const }),
    });
    return options.stderr === true ? stdout + stderr : stdout;
  } catch (error) {
    const failure = error as {
      code?: unknown;
      killed?: boolean;
      signal?: string | null;
    };
    if (failure.code === "ENOENT") {
      throw new Error(`${command} is not installed`);
    }
    if (failure.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      throw new ProgramRunFailure(`${command} wrote more output than is kept`);
    if (options.timeoutMs !== undefined && failure.killed === true)
      throw new ProgramRunFailure(
        `${command} ran past its time limit of ${options.timeoutMs / 1000} seconds`,
      );
    if (typeof failure.signal === "string")
      throw new ProgramRunFailure(`${command} was killed (${failure.signal})`);
    throw error;
  }
}

export type PdfTextResult =
  | { status: "succeeded"; text: DocumentText; outcome: CallOutcome }
  | { status: "failed"; error: ItemFailure; outcome: CallOutcome }
  | { status: "skipped"; service: string; retryAfter: string };

export type PdfTextClient = {
  extractText(file: StoredBinaryFile): Promise<PdfTextResult>;
  skips(): ServiceSkips[];
};

export function pdfPageCountRequest(sha256: string): CallRequest {
  return {
    service: "pdf-text",
    operation: "page-count",
    inputs: [{ name: "pdf", sha256 }],
  };
}

export function pdfPageTextRequest(sha256: string, page: number): CallRequest {
  return {
    service: "pdf-text",
    operation: "page-text",
    parameters: {
      page,
      ocrDpi: OCR_DPI,
      minTextLayerChars: MIN_TEXT_LAYER_CHARS,
      ignoredTextLayerLines: COURT_HEADER_STAMP.source,
    },
    inputs: [{ name: "pdf", sha256 }],
  };
}

function exitedWithStatus(error: unknown): error is Error & { code: number } {
  return (
    error instanceof Error &&
    typeof (error as { code?: unknown }).code === "number"
  );
}

export function createPdfTextClient(
  deps: ClientDeps & { runCommand?: CommandRunner },
): PdfTextClient {
  const runProgram = deps.runCommand ?? runCommand;
  // Every program run of the client has the time limit.
  const run: CommandRunner = (command, args, options) =>
    runProgram(command, args, { timeoutMs: PROGRAM_TIME_LIMIT_MS, ...options });
  // The versions the check read; every outcome records them.
  let toolVersions: PdfToolVersions | undefined;

  const base = createServiceClientBase({
    ...deps,
    service: "pdf-text",
    check: async () => {
      const failures: { tool: string; message: string }[] = [];
      const versions = new Map<string, string>();
      for (const tool of TOOLS) {
        try {
          // The poppler programs write their version to standard error.
          const output = await run(
            tool,
            [tool === "tesseract" ? "--version" : "-v"],
            { stderr: true },
          );
          const version = (
            tool === "tesseract" ? /^tesseract (\S+)/m : /^\S+ version (\S+)/m
          ).exec(output)?.[1];
          if (version === undefined)
            throw new Error(`${tool} did not report its version`);
          versions.set(tool, version);
        } catch (error) {
          failures.push({
            tool,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (failures.length === 0) {
        toolVersions = {
          poppler: versions.get("pdfinfo")!,
          tesseract: versions.get("tesseract")!,
        };
        return { ok: true };
      }
      const names = new Intl.ListFormat("en", { type: "conjunction" }).format(
        failures.map(({ tool }) => tool),
      );
      return {
        ok: false,
        reason: `${names} cannot be run; \`mise install\` provides the PDF tools (${failures.map(({ tool, message }) => `${tool}: ${message}`).join("; ")})`,
      };
    },
  });

  // Runs the work with a runner that remembers the program it ran last, so a
  // failure names the program that failed.
  async function attempt(
    work: (run: CommandRunner) => Promise<unknown>,
  ): Promise<CallAttempt> {
    let program = "";
    const tracked: CommandRunner = (command, args, options) => {
      program = command;
      return run(command, args, options);
    };
    // The check has run before any attempt, so the versions are known.
    const facts = toolVersions === undefined ? {} : { toolVersions };
    try {
      return { kind: "response", response: await work(tracked), ...facts };
    } catch (error) {
      if (error instanceof ProgramRunFailure)
        return { kind: "item-failure", message: error.message, ...facts };
      if (!exitedWithStatus(error)) throw error;
      // Only a program the runner ran can exit with a status.
      if (program === "")
        throw new Error(
          "pdf-text: a program exited with a status, but no program was run (invariant broken).",
          { cause: error },
        );
      return {
        kind: "item-failure",
        message: `${program} could not read the file: ${error.message}`,
        ...facts,
      };
    }
  }

  // The answer of a request, read with `use`. A saved answer, from an
  // earlier command, that cannot be used (bytes that are not JSON too) is
  // asked for again once and the fresh answer is used; a fresh answer that
  // cannot be used stops the run (owner, 2026-12-21).
  async function usable<T>(
    request: CallRequest,
    call: () => Promise<CallAttempt>,
    use: (response: unknown) => Read<T>,
    what: string,
  ): Promise<
    | { status: "succeeded"; value: T; outcome: CallOutcome }
    | Exclude<PdfTextResult, { status: "succeeded" }>
  > {
    let answer = await base.cachedCall(request, call);
    for (;;) {
      if (answer.status !== "succeeded") return answer;
      let read: Read<T>;
      try {
        read = use(await base.jsonResponse(answer.outcome));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        read = {
          ok: false,
          problem: `pdf-text: the ${what} cannot be read (${error.message}).`,
        };
      }
      if (read.ok)
        return {
          status: "succeeded",
          value: read.value,
          outcome: answer.outcome,
        };
      if (answer.outcome.commandId === deps.commandId)
        throw new Error(read.problem);
      answer = await base.cachedCall(request, call, { force: true });
    }
  }

  return {
    async extractText(file) {
      const sha256 = file.envelope.spec.sha256;
      const countWhat = `page count of ${sha256}`;
      const counted = await usable(
        pdfPageCountRequest(sha256),
        () =>
          attempt(async (tracked) => ({
            pages: parsePageCount(await tracked("pdfinfo", [file.filePath])),
          })),
        (response) => readSaved(pageCountSchema, response, countWhat),
        countWhat,
      );
      if (counted.status !== "succeeded") return counted;
      const pageCount = counted.value.pages;
      const pages: DocumentPage[] = [];
      let outcome = counted.outcome;
      for (let page = 1; page <= pageCount; page += 1) {
        const what = `text of page ${page} of ${sha256}`;
        const read = await usable(
          pdfPageTextRequest(sha256, page),
          () =>
            attempt(async (tracked) => {
              const workDir = await imageDirectory();
              try {
                return await extractPage(file.filePath, page, workDir, tracked);
              } finally {
                await rm(workDir, { recursive: true, force: true });
              }
            }),
          (response) => {
            const saved = readSaved(pageSchema, response, what);
            if (!saved.ok || saved.value.page === page) return saved;
            return {
              ok: false,
              problem: `pdf-text: the text of page ${page} of ${sha256} is the text of page ${saved.value.page}.`,
            };
          },
          what,
        );
        if (read.status !== "succeeded") return read;
        pages.push(read.value);
        outcome = read.outcome;
      }
      return { status: "succeeded", text: { pages }, outcome };
    },
    skips: () => {
      const skips = base.skips();
      return skips === undefined ? [] : [skips];
    },
  };
}
