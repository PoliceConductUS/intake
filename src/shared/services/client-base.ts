import type { BinaryFileOrigin, StoredBinaryFile } from "../io/BinaryFile.js";
import {
  callRequestFingerprint,
  type CallOutcome,
  type CallRequest,
  type CallResultEnvelope,
} from "../io/CallResult.js";

export type CallCache = {
  readCallResult(request: CallRequest): Promise<CallResultEnvelope | undefined>;
  appendOutcome(
    request: CallRequest,
    outcome: CallOutcome,
  ): Promise<CallResultEnvelope>;
  standingOutcome(
    envelope: CallResultEnvelope | undefined,
    now: Date,
  ): CallOutcome | undefined;
  readBinaryFile(sha256: string): Promise<StoredBinaryFile | undefined>;
  writeBinaryFile(input: {
    bytes: Buffer;
    contentType: string;
    extension: string;
    origin: BinaryFileOrigin;
  }): Promise<StoredBinaryFile>;
};

type ServiceFacts = {
  httpStatus?: number;
  requestId?: string;
  stopReason?: string;
  requestedModel?: string;
  model?: string;
  usage?: Record<string, unknown>;
  toolVersions?: { poppler: string; tesseract: string };
};

export type CallAttempt =
  | ({ kind: "response"; response: unknown } & ServiceFacts)
  | ({
      kind: "file";
      bytes: Buffer;
      contentType: string;
      extension: string;
      httpStatus: number;
    } & ServiceFacts)
  | ({ kind: "item-failure"; message: string } & ServiceFacts)
  // An answer that does not fit its schema: a changed shape. Every caller
  // that gets kind `shape` stops the run (owner, 2026-12-22).
  | ({ kind: "shape-failure"; message: string } & ServiceFacts)
  | {
      kind: "outage";
      message: string;
      httpStatus?: number;
      requestedModel?: string;
      retryAfterSeconds?: number;
      /** This attempt got further than the one before, so retries start over. */
      progressed?: boolean;
    };

export type ServiceCheck = { ok: true } | { ok: false; reason: string };

export type ItemFailure = { kind: "item" | "shape"; message: string };

export type CachedCallResult =
  | { status: "succeeded"; outcome: CallOutcome }
  | { status: "failed"; error: ItemFailure; outcome: CallOutcome }
  | { status: "skipped"; service: string; retryAfter: string };

export type ServiceSkips = {
  service: string;
  downAt?: string;
  skipped: number;
  retryAfter: string;
};

export type ClientDeps = {
  cache: CallCache;
  commandId: string;
  intakeVersion: () => string;
  now: () => Date;
  sleep: (milliseconds: number) => Promise<void>;
  logger?: { info(message: string): void };
  maxRetries?: number;
  maxBackoffMs?: number;
};

export class ServiceUnavailableError extends Error {
  constructor(
    readonly service: string,
    reason: string,
  ) {
    super(
      `${service} is not available: ${reason}. No work that needs it was started.`,
    );
    this.name = "ServiceUnavailableError";
  }
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const INLINE_RESPONSE_LIMIT = 256 * 1024;

export type ServiceClientBase = ReturnType<typeof createServiceClientBase>;

export function createServiceClientBase(
  deps: ClientDeps & {
    service: string;
    check: () => Promise<ServiceCheck>;
    /** Asked after a call fails through every retry. The check when not given. */
    recheck?: () => Promise<ServiceCheck>;
  },
) {
  const maxRetries = deps.maxRetries ?? 5;
  const maxBackoffMs = deps.maxBackoffMs ?? 60_000;
  const inFlight = new Map<string, Promise<CachedCallResult>>();
  let checked: Promise<void> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let down: { at: string; retryAfter: string } | undefined;
  let skips: ServiceSkips | undefined;

  function skip(retryAfter: string): CachedCallResult {
    skips = {
      service: deps.service,
      ...(down === undefined ? {} : { downAt: down.at }),
      skipped: (skips?.skipped ?? 0) + 1,
      retryAfter:
        skips === undefined || skips.retryAfter < retryAfter
          ? retryAfter
          : skips.retryAfter,
    };
    return { status: "skipped", service: deps.service, retryAfter };
  }

  function fromOutcome(outcome: CallOutcome): CachedCallResult {
    if (outcome.status === "succeeded") return { status: "succeeded", outcome };
    const { error } = outcome;
    if (error === undefined)
      throw new Error(
        `A ${deps.service} failed outcome has no error (invariant broken).`,
      );
    if (error.kind === "item" || error.kind === "shape")
      return {
        status: "failed",
        error: { kind: error.kind, message: error.message },
        outcome,
      };
    if (outcome.retryAfter === undefined)
      throw new Error(
        `A ${deps.service} outage outcome has no retryAfter: it would never be tried again.`,
      );
    return skip(outcome.retryAfter);
  }

  function ensureChecked(): Promise<void> {
    checked ??= deps.check().then((result) => {
      if (!result.ok)
        throw new ServiceUnavailableError(deps.service, result.reason);
    });
    return checked;
  }

  async function attemptWithRetries(
    call: () => Promise<CallAttempt>,
  ): Promise<CallAttempt> {
    for (let attempt = 0; ; attempt += 1) {
      const result = await call();
      if (result.kind === "outage" && result.progressed) attempt = 0;
      if (result.kind !== "outage" || attempt >= maxRetries) return result;
      const waitMs = Math.min(
        maxBackoffMs,
        result.retryAfterSeconds !== undefined
          ? result.retryAfterSeconds * 1000
          : 1000 * 2 ** attempt,
      );
      deps.logger?.info(
        `${deps.service}: ${result.message}; trying again in ${Math.round(waitMs / 1000)}s (${attempt + 1} of ${maxRetries}).`,
      );
      await deps.sleep(waitMs);
    }
  }

  async function record(
    request: CallRequest,
    startedAt: string,
    result: CallAttempt,
    refreshAfterMs: number | undefined,
  ): Promise<CallOutcome> {
    const completed = deps.now();
    const common = {
      startedAt,
      completedAt: completed.toISOString(),
      ...(result.httpStatus === undefined
        ? {}
        : { httpStatus: result.httpStatus }),
      ...("requestId" in result && result.requestId !== undefined
        ? { requestId: result.requestId }
        : {}),
      ...("stopReason" in result && result.stopReason !== undefined
        ? { stopReason: result.stopReason }
        : {}),
      ...(result.requestedModel === undefined
        ? {}
        : { requestedModel: result.requestedModel }),
      ...("model" in result && result.model !== undefined
        ? { model: result.model }
        : {}),
      ...("usage" in result && result.usage !== undefined
        ? { usage: result.usage }
        : {}),
      ...("toolVersions" in result && result.toolVersions !== undefined
        ? { toolVersions: result.toolVersions }
        : {}),
      commandId: deps.commandId,
      intakeVersion: deps.intakeVersion(),
    };
    const after = (milliseconds: number) =>
      new Date(completed.getTime() + milliseconds).toISOString();
    let outcome: CallOutcome;
    if (result.kind === "outage") {
      outcome = {
        ...common,
        status: "failed",
        error: { kind: "service", message: result.message },
        retryAfter: after(
          result.retryAfterSeconds !== undefined
            ? result.retryAfterSeconds * 1000
            : HOUR_MS,
        ),
      };
    } else if (
      result.kind === "item-failure" ||
      result.kind === "shape-failure"
    ) {
      outcome = {
        ...common,
        status: "failed",
        error: {
          kind: result.kind === "item-failure" ? "item" : "shape",
          message: result.message,
        },
        retryAfter: after(DAY_MS),
      };
    } else {
      const stale =
        refreshAfterMs === undefined
          ? {}
          : { retryAfter: after(refreshAfterMs) };
      const json =
        result.kind === "response"
          ? Buffer.from(JSON.stringify(result.response))
          : undefined;
      if (json !== undefined && json.length <= INLINE_RESPONSE_LIMIT) {
        outcome = {
          ...common,
          ...stale,
          status: "succeeded",
          response: JSON.parse(json.toString()),
        };
      } else {
        if (request.url === undefined)
          throw new Error(
            `A ${deps.service} answer that is kept as a file needs the request's URL for the file's origin.`,
          );
        if (result.httpStatus === undefined)
          throw new Error(
            `A ${deps.service} answer that is kept as a file needs its HTTP status for the file's origin.`,
          );
        const kept =
          result.kind === "file"
            ? {
                bytes: result.bytes,
                contentType: result.contentType,
                extension: result.extension,
              }
            : json === undefined
              ? undefined
              : {
                  bytes: json,
                  contentType: "application/json",
                  extension: "json",
                };
        if (kept === undefined)
          throw new Error(
            `A ${deps.service} answer that is kept as a file has no bytes (invariant broken).`,
          );
        const stored = await deps.cache.writeBinaryFile({
          ...kept,
          origin: {
            kind: "download",
            url: request.url,
            retrievedAt: common.completedAt,
            httpStatus: result.httpStatus,
          },
        });
        outcome = {
          ...common,
          ...stale,
          status: "succeeded",
          file: stored.envelope.spec.sha256,
        };
      }
    }
    await deps.cache.appendOutcome(request, outcome);
    return outcome;
  }

  async function callService(
    request: CallRequest,
    call: () => Promise<CallAttempt>,
    refreshAfterMs: number | undefined,
  ): Promise<CachedCallResult> {
    if (down !== undefined) return skip(down.retryAfter);
    await ensureChecked();
    const startedAt = deps.now().toISOString();
    let result = await attemptWithRetries(call);
    if (result.kind === "outage") {
      const { kind, retryAfterSeconds, progressed, ...facts } = result;
      // A service that still answers its check is up: only this call failed.
      if ((await (deps.recheck ?? deps.check)()).ok)
        result = { ...facts, kind: "item-failure" };
    }
    const outcome = await record(request, startedAt, result, refreshAfterMs);
    if (result.kind === "outage") {
      if (outcome.retryAfter === undefined)
        throw new Error(
          `A ${deps.service} outage outcome has no retryAfter: it would never be tried again (invariant broken).`,
        );
      down = { at: outcome.completedAt, retryAfter: outcome.retryAfter };
      deps.logger?.info(
        `${deps.service}: down at ${down.at} (${result.message}); its calls are skipped for the rest of this command.`,
      );
    }
    return fromOutcome(outcome);
  }

  async function cachedCall(
    request: CallRequest,
    call: () => Promise<CallAttempt>,
    options: { refreshAfterMs?: number; force?: true } = {},
  ): Promise<CachedCallResult> {
    const enqueue = () => {
      const queued = queue.then(() =>
        callService(request, call, options.refreshAfterMs),
      );
      queue = queued.catch(() => undefined);
      return queued;
    };
    // A forced call skips the saved answer and any call already running for
    // the same request; its outcome is appended like any other (ADR 0039).
    if (options.force === true) return enqueue();
    const fingerprint = callRequestFingerprint(request);
    const pending = inFlight.get(fingerprint);
    if (pending !== undefined) return pending;
    const run = (async () => {
      const standing = deps.cache.standingOutcome(
        await deps.cache.readCallResult(request),
        deps.now(),
      );
      if (standing !== undefined) return fromOutcome(standing);
      return enqueue();
    })();
    inFlight.set(fingerprint, run);
    try {
      return await run;
    } finally {
      inFlight.delete(fingerprint);
    }
  }

  async function binaryFile(outcome: CallOutcome): Promise<StoredBinaryFile> {
    if (outcome.file === undefined)
      throw new Error(`A ${deps.service} outcome names no file.`);
    const stored = await deps.cache.readBinaryFile(outcome.file);
    if (stored === undefined)
      throw new Error(
        `A ${deps.service} outcome names a file the cache does not hold: ${outcome.file}`,
      );
    return stored;
  }

  async function jsonResponse(outcome: CallOutcome): Promise<unknown> {
    if (outcome.file === undefined) return outcome.response;
    return JSON.parse((await binaryFile(outcome)).bytes.toString("utf8"));
  }

  return {
    service: deps.service,
    cachedCall,
    binaryFile,
    jsonResponse,
    skips: (): ServiceSkips | undefined => skips,
  };
}

export type HttpAnswer =
  | { kind: "answer"; status: number; headers: Headers; body: Buffer }
  | { kind: "outage"; message: string };

export async function httpGet(
  fetchFn: typeof fetch,
  url: string,
  options: { headers?: Record<string, string>; timeoutMs: number },
): Promise<HttpAnswer> {
  try {
    const response = await fetchFn(url, {
      headers: options.headers,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    return {
      kind: "answer",
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    };
  } catch (error) {
    return {
      kind: "outage",
      message: `no answer from ${new URL(url).host} (${error instanceof Error ? error.message : String(error)})`,
    };
  }
}

export function retryAfterSeconds(
  headers: { get(name: string): string | null },
  now: Date,
): number | undefined {
  const value = headers.get("retry-after");
  if (value === null || value.trim() === "") return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value.trim());
  const at = Date.parse(value);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - now.getTime()) / 1000));
}

// Design section 4: 401, 403, 429 and 5xx can be the service's failure; any other
// status that is not a success is a failure of the one item asked for.
export function httpFailure(
  answer: Extract<HttpAnswer, { kind: "answer" }>,
  url: string,
  now: Date,
): Extract<CallAttempt, { kind: "item-failure" | "outage" }> | undefined {
  if (answer.status >= 200 && answer.status < 300) return undefined;
  if ([401, 403, 429].includes(answer.status) || answer.status >= 500) {
    const seconds = retryAfterSeconds(answer.headers, now);
    return {
      kind: "outage",
      message: `HTTP ${answer.status} from ${new URL(url).host}`,
      httpStatus: answer.status,
      ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }),
    };
  }
  return {
    kind: "item-failure",
    message: `HTTP ${answer.status} for ${url}`,
    httpStatus: answer.status,
  };
}

export function formatServiceSkips(skips: readonly ServiceSkips[]): string[] {
  return skips.map((entry) =>
    entry.downAt === undefined
      ? `${entry.service}: ${entry.skipped} call(s) skipped while waiting after an earlier outage. Try again after ${entry.retryAfter}.`
      : `${entry.service}: went down at ${entry.downAt}; ${entry.skipped} call(s) skipped. Try again after ${entry.retryAfter}.`,
  );
}

/** The error of an acquire that skipped calls, one line for each. */
export function incompleteAcquire(
  sourceId: string,
  lines: readonly string[],
): Error {
  return new Error(
    `${sourceId}: the acquire is not complete. Run it again to make the skipped calls.\n${lines.join("\n")}`,
  );
}

/** Throws when calls were skipped: an acquire that skipped calls is not complete. */
export function requireNoSkips(
  sourceId: string,
  skips: readonly ServiceSkips[],
): void {
  if (skips.length > 0)
    throw incompleteAcquire(sourceId, formatServiceSkips(skips));
}
