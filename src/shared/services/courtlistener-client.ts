import { z } from "zod";
import type { CallOutcome, CallRequest } from "../io/CallResult.js";
import { zodProblems } from "../zod-problems.js";
import { isRealDay } from "../names/agency-personnel-on-date.js";
import {
  createServiceClientBase,
  httpFailure,
  httpGet,
  type CallAttempt,
  type ClientDeps,
  type ItemFailure,
  type ServiceSkips,
} from "./client-base.js";

const ORIGIN = "https://www.courtlistener.com";
const API = `${ORIGIN}/api/rest/v4`;

type Records = Record<string, unknown>[];

// A saved list answer as every page put together. A fresh answer is checked
// page by page; a saved one is checked here, as it is read back.
const savedRecords = z.object({
  results: z.array(z.record(z.string(), z.unknown())),
});
// The docket fields intake reads. A field of the wrong type is an answer that
// cannot be read, so a saved one gets one forced request (owner, 2026-12-22);
// a blank or missing address, court or docket number is a readable answer
// that lacks data (owner's rulings, 2026-12-20).
const docketShape = z
  .object({
    absolute_url: z.string().nullish(),
    court_id: z.string().nullish(),
    docket_number: z.string().nullish(),
    case_name: z.string().nullish(),
    cause: z.string().nullish(),
    date_filed: z.string().nullish(),
    // Blank, or only spaces, means no date, as null does.
    date_terminated: z
      .string()
      .refine(
        (value) => value.trim() === "" || isRealDay(value.trim()),
        "is not a real day",
      )
      .nullish(),
  })
  .passthrough();
export type CourtListenerDocket = z.infer<typeof docketShape>;
type Failed = { status: "failed"; error: ItemFailure; outcome: CallOutcome };
type Skipped = { status: "skipped"; service: string; retryAfter: string };

export type CourtListenerSearchResult =
  | { status: "succeeded"; results: Records; outcome: CallOutcome }
  | Failed
  | Skipped;

export type CourtListenerEntriesResult =
  | { status: "succeeded"; entries: Records; outcome: CallOutcome }
  | Failed
  | Skipped;

export type CourtListenerPartiesResult =
  | { status: "succeeded"; parties: Records; outcome: CallOutcome }
  | Failed
  | Skipped;

export type CourtListenerDocketResult =
  | { status: "succeeded"; docket: CourtListenerDocket; outcome: CallOutcome }
  | Failed
  | Skipped;

export type ComplaintSearch = {
  /** Plain names; each is sent in every spelling of `complaintSearchPhrases`. */
  names: readonly string[];
  courts: readonly string[];
  filedAfter: string;
};

type CallOptions = { refreshAfterMs?: number };

export type CourtListenerClient = {
  /**
   * Complaint documents whose text has one of the names (`type=rd`).
   * `force: true` skips the saved answer and any running call for it.
   */
  searchComplaints(
    input: ComplaintSearch,
    options?: CallOptions & { force?: true },
  ): Promise<CourtListenerSearchResult>;
  /** `force: true` skips the saved answer and any running call for it. */
  docketEntries(
    docketId: string,
    options?: CallOptions & { force?: true },
  ): Promise<CourtListenerEntriesResult>;
  /**
   * Every party of the docket, not only those in its caption. `force: true`
   * skips the saved answer and any running call for it.
   */
  docketParties(
    docketId: string,
    options?: CallOptions & { force?: true },
  ): Promise<CourtListenerPartiesResult>;
  /** `force: true` skips the saved answer and any running call for it. */
  docket(
    docketId: string,
    options?: CallOptions & { force?: true },
  ): Promise<CourtListenerDocketResult>;
  /** Whether the outcome was saved by an earlier command, not made by this one. */
  saved(outcome: CallOutcome): boolean;
  skips(): ServiceSkips[];
};

/** How long a saved answer is used before it is asked for again. */
export const REFRESH_ENTRIES_MS = 120 * 86_400_000;

// The account may make 75 requests a minute and 5,000 an hour. 70 a minute, evenly
// spaced, stays under both.
const REQUEST_INTERVAL_MS = Math.ceil(60_000 / 70);

export function docketIdFromUrl(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.origin !== ORIGIN) return undefined;
  return /^\/docket\/(\d+)\//.exec(parsed.pathname)?.[1];
}

/**
 * The spellings of a name that CourtListener treats as different: a name with
 * an apostrophe, or with the word "Sheriffs", in a straight apostrophe, a curly
 * one and none, all its apostrophes changed together. A slash, a backslash
 * or a double quotation mark becomes a space: CourtListener fails on a slash,
 * and a quotation mark would end the phrase.
 */
export function nameSpellings(name: string): string[] {
  const plain = name
    .replace(/[/\\"]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\u2019/g, "'")
    .replace(
      /\bSheriffs\b/gi,
      (word) => `${word.slice(0, -1)}'${word.slice(-1)}`,
    );
  if (plain === "") return [];
  if (!plain.includes("'")) return [plain];
  return [plain, plain.replace(/'/g, "\u2019"), plain.replace(/'/g, "")];
}

/** A CourtListener request, which always has its URL. */
type UrlRequest = CallRequest & { url: string };

/** Every spelling of the names, each once, sorted. */
export function complaintSearchPhrases(names: readonly string[]): string[] {
  return [...new Set(names.flatMap(nameSpellings))].sort();
}

export function searchComplaintsRequest(input: ComplaintSearch): UrlRequest {
  const phrases = complaintSearchPhrases(input.names);
  if (phrases.length === 0)
    throw new Error("A CourtListener complaint search needs a name.");
  if (input.courts.length === 0)
    throw new Error("A CourtListener complaint search needs a court.");
  const params = new URLSearchParams({
    type: "rd",
    q: `plain_text:(${phrases.map((phrase) => `"${phrase}"`).join(" OR ")}) AND (description:complaint OR short_description:complaint)`,
    court: input.courts.join(" "),
    filed_after: input.filedAfter,
  });
  return {
    service: "courtlistener",
    operation: "search",
    url: `${API}/search/?${params.toString()}`,
  };
}

function docketIdOf(docketId: string): string {
  if (!/^\d+$/.test(docketId))
    throw new Error(`Invalid CourtListener docket ID: ${docketId}`);
  return docketId;
}

export function docketRequest(docketId: string): UrlRequest {
  return {
    service: "courtlistener",
    operation: "docket",
    url: `${API}/dockets/${docketIdOf(docketId)}/`,
  };
}

export function docketPartiesRequest(docketId: string): UrlRequest {
  return {
    service: "courtlistener",
    operation: "parties",
    url: `${API}/parties/?docket=${docketIdOf(docketId)}`,
  };
}

export function docketEntriesRequest(docketId: string): UrlRequest {
  return {
    service: "courtlistener",
    operation: "docket-entries",
    url: `${API}/docket-entries/?docket=${docketIdOf(docketId)}&order_by=entry_number`,
  };
}

/** A JSON object: not null and not a list. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createCourtListenerClient(
  deps: ClientDeps & {
    fetch: typeof fetch;
    readToken: () => string | undefined;
    timeoutMs?: number;
    requestIntervalMs?: number;
  },
): CourtListenerClient {
  const timeoutMs = deps.timeoutMs ?? 60_000;
  const requestIntervalMs = deps.requestIntervalMs ?? REQUEST_INTERVAL_MS;
  let token: string | undefined;
  let nextRequestAt = 0;

  async function get(url: string) {
    if (new URL(url).origin !== ORIGIN)
      throw new Error(
        `Refusing to send the CourtListener token outside ${ORIGIN}: ${url}`,
      );
    const wait = nextRequestAt - deps.now().getTime();
    if (wait > 0) await deps.sleep(wait);
    nextRequestAt = deps.now().getTime() + requestIntervalMs;
    return httpGet(deps.fetch, url, {
      headers: { Authorization: `Token ${token}` },
      timeoutMs,
    });
  }

  const base = createServiceClientBase({
    ...deps,
    service: "courtlistener",
    check: async () => {
      token = deps.readToken()?.trim();
      if (token === undefined || token === "")
        return { ok: false, reason: "COURTLISTENER_API_TOKEN is not set" };
      const answer = await get(`${API}/courts/?page_size=1`);
      if (answer.kind === "outage")
        return { ok: false, reason: answer.message };
      if (answer.status === 401 || answer.status === 403)
        return {
          ok: false,
          reason: `CourtListener rejected COURTLISTENER_API_TOKEN (HTTP ${answer.status})`,
        };
      if (answer.status < 200 || answer.status >= 300)
        return {
          ok: false,
          reason: `HTTP ${answer.status} from CourtListener`,
        };
      return { ok: true };
    },
  });

  // Reads every page. An attempt after an outage starts at the page that
  // failed: a long search passes the limit on requests a minute many times.
  function allPages(firstUrl: string): () => Promise<CallAttempt> {
    const results: Records = [];
    const seen = new Set<string>();
    let url: string | null = firstUrl;
    return async () => {
      let httpStatus = 200;
      let progressed = false;
      while (url !== null) {
        // A next link that repeats or leaves the API is an answer that
        // cannot be read, with the status of the page that gave it.
        if (seen.has(url) || !url.startsWith(`${API}/`))
          return {
            kind: "item-failure",
            message: `CourtListener gave an unusable next page for ${firstUrl}: ${url}`,
            httpStatus,
          };
        const answer = await get(url);
        if (answer.kind === "outage") return { ...answer, progressed };
        const failure = httpFailure(answer, url, deps.now());
        if (failure !== undefined)
          return failure.kind === "outage"
            ? { ...failure, progressed }
            : failure;
        seen.add(url);
        httpStatus = answer.status;
        let page: unknown;
        try {
          page = JSON.parse(answer.body.toString("utf8"));
        } catch {
          page = undefined;
        }
        if (
          !isRecord(page) ||
          !Array.isArray(page.results) ||
          !page.results.every(isRecord) ||
          (page.next !== null &&
            page.next !== undefined &&
            typeof page.next !== "string")
        )
          return {
            kind: "item-failure",
            message: `CourtListener's answer for ${url} does not have the expected shape.`,
            httpStatus,
          };
        results.push(...page.results);
        url = page.next === undefined || page.next === "" ? null : page.next;
        progressed = true;
      }
      return { kind: "response", response: { results }, httpStatus };
    };
  }

  function oneObject(url: string): () => Promise<CallAttempt> {
    return async () => {
      const answer = await get(url);
      if (answer.kind === "outage") return answer;
      const failure = httpFailure(answer, url, deps.now());
      if (failure !== undefined) return failure;
      let body: unknown;
      try {
        body = JSON.parse(answer.body.toString("utf8"));
      } catch {
        body = undefined;
      }
      if (!isRecord(body))
        return {
          kind: "item-failure",
          message: `CourtListener's answer for ${url} does not have the expected shape.`,
          httpStatus: answer.status,
        };
      return { kind: "response", response: body, httpStatus: answer.status };
    };
  }

  // The JSON of a succeeded call, or, when its saved file is not JSON, an item
  // failure the acquire treats as an answer that cannot be read (owner,
  // 2026-12-21).
  async function savedJson(
    request: UrlRequest,
    outcome: CallOutcome,
  ): Promise<{ ok: true; json: unknown } | Failed> {
    try {
      return { ok: true, json: await base.jsonResponse(outcome) };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return {
        status: "failed",
        error: {
          kind: "item",
          message: `CourtListener's saved answer for ${request.url} is not JSON (${error.message}).`,
        },
        outcome,
      };
    }
  }

  async function records(
    request: UrlRequest,
    options: CallOptions & { force?: true },
  ): Promise<
    | { status: "succeeded"; records: Records; outcome: CallOutcome }
    | Failed
    | Skipped
  > {
    const result = await base.cachedCall(
      request,
      allPages(request.url),
      options,
    );
    if (result.status !== "succeeded") return result;
    const read = await savedJson(request, result.outcome);
    if (!("ok" in read)) return read;
    const saved = savedRecords.safeParse(read.json);
    if (!saved.success)
      return {
        status: "failed",
        error: {
          kind: "item",
          message: `CourtListener's saved answer for ${request.url} does not have the expected shape (${zodProblems(saved.error)}).`,
        },
        outcome: result.outcome,
      };
    return {
      status: "succeeded",
      records: saved.data.results,
      outcome: result.outcome,
    };
  }

  return {
    async searchComplaints(input, options = {}) {
      const result = await records(searchComplaintsRequest(input), options);
      if (result.status !== "succeeded") return result;
      return {
        status: "succeeded",
        results: result.records,
        outcome: result.outcome,
      };
    },
    async docketEntries(docketId, options = {}) {
      const result = await records(docketEntriesRequest(docketId), options);
      if (result.status !== "succeeded") return result;
      return {
        status: "succeeded",
        entries: result.records,
        outcome: result.outcome,
      };
    },
    async docketParties(docketId, options = {}) {
      const result = await records(docketPartiesRequest(docketId), options);
      if (result.status !== "succeeded") return result;
      return {
        status: "succeeded",
        parties: result.records,
        outcome: result.outcome,
      };
    },
    async docket(docketId, options = {}) {
      const request = docketRequest(docketId);
      const result = await base.cachedCall(
        request,
        oneObject(request.url),
        options,
      );
      if (result.status !== "succeeded") return result;
      const read = await savedJson(request, result.outcome);
      if (!("ok" in read)) return read;
      const fits = docketShape.safeParse(read.json);
      if (!fits.success)
        return {
          status: "failed",
          error: {
            kind: "item",
            message: `CourtListener's saved answer for ${request.url} does not have the expected shape (${zodProblems(fits.error)}).`,
          },
          outcome: result.outcome,
        };
      return {
        status: "succeeded",
        docket: fits.data,
        outcome: result.outcome,
      };
    },
    saved: (outcome) => outcome.commandId !== deps.commandId,
    skips: () => {
      const skips = base.skips();
      return skips === undefined ? [] : [skips];
    },
  };
}
