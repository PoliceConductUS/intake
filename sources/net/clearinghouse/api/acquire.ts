import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AcquireDeps,
  SourceAcquire,
} from "../../../../src/cli/transform/source-transform.js";
import { CLEARINGHOUSE_STATE_ID } from "./state-ids.js";
import { bodyExcerpt } from "../../../lib/body-excerpt.js";
import { z } from "zod";
import { zodProblems } from "../../../../src/shared/zod-problems.js";
import { docketShape, searchCaseShape } from "./case-shape.js";

const API = "https://clearinghouse.net/api/v2p1";

// A page of search results, and a case's list of dockets. Every field the
// transform reads is checked (case-shape.ts); any other shape means the API
// changed, and that agency's search fails loudly (owner, 2026-12-22).
const searchPage = z.object({
  results: z.array(searchCaseShape),
  next: z.string().nullish(),
});
const docketList = z.array(docketShape);
// The dockets of a case come as a bare list or as a page with a results list.
const docketsAnswer = z.union([
  docketList,
  z.object({ results: docketList, next: z.string().nullish() }).passthrough(),
]);
const POLICING_CASE_TYPE = 5039;
const MAX_RETRIES = 5;
const MAX_BACKOFF_MS = 60_000;

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

/**
 * A call to the Clearinghouse that failed: no answer, or an error status after
 * its retries. It is the only error an agency's search is skipped for; the
 * acquire fails at its end, naming the agency.
 */
class ClearinghouseCallError extends Error {}

// The Clearinghouse API answers a zero-match search with HTTP 400 and a body of
// `["No results for {...}"]` rather than 200 with an empty result set. That is a
// normal "this agency has no cases", not a failure.
export function isNoResults(status: number, body: unknown): boolean {
  return (
    status === 400 &&
    Array.isArray(body) &&
    String(body[0] ?? "").startsWith("No results")
  );
}

export const acquire: SourceAcquire = async ({
  sourceDir,
  env,
  data,
  logger,
}: AcquireDeps) => {
  const log = logger ?? { info() {} };
  const token = env.CLEARING_HOUSE_API_TOKEN;
  if (token === undefined || token.trim() === "") {
    throw new Error(
      "net/clearinghouse/api: CLEARING_HOUSE_API_TOKEN is required to search the Clearinghouse.",
    );
  }
  await mkdir(sourceDir, { recursive: true });
  const apiLogPath = path.join(sourceDir, ".api-calls.jsonl");

  // The parsed body of a 200 answer; its shape is checked by the caller.
  const fetchJson = async (url: string): Promise<unknown> => {
    if (new URL(url).origin !== new URL(API).origin)
      throw new Error(
        "Refusing an authenticated request outside the API origin.",
      );
    for (let attempt = 0; ; attempt += 1) {
      // A request with no answer, or an answer whose body cannot be read, is
      // a failed call.
      let response: Response;
      let text: string;
      try {
        response = await fetch(url, {
          headers: { Authorization: `Token ${token}` },
        });
        text = await response.text();
      } catch (error) {
        throw new ClearinghouseCallError(
          `clearinghouse: no answer for ${url}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      await appendFile(
        // codeql[js/http-to-file-access] This fixed JSONL file preserves the source response for audit; downstream transforms parse JSON and never execute it.
        apiLogPath,
        `${JSON.stringify({
          at: new Date().toISOString(),
          url,
          status: response.status,
          // Log the body on any non-2xx so a failure is diagnosable from the log
          // alone, without re-running the request to see why.
          ...(response.ok ? {} : { body }),
        })}\n`,
      );
      if (response.ok) return body;
      // A zero-match search is a 400 here (see isNoResults) — return an empty
      // page instead of throwing, so an agency with no cases is not a failure.
      if (isNoResults(response.status, body)) {
        return { results: [], next: "" };
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= MAX_RETRIES) {
        throw new ClearinghouseCallError(
          `clearinghouse: ${response.status} for ${url}: ${bodyExcerpt(body)}`,
        );
      }
      const retryAfter = Number(response.headers.get("retry-after"));
      const waitMs =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt);
      log.info(
        `clearinghouse: ${response.status} throttled; retrying in ${Math.round(waitMs / 1000)}s (attempt ${attempt + 1}/${MAX_RETRIES}).`,
      );
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  };

  // A case's dockets carry the court-assigned docket number (`docket_number_manual`
  // / `recap_docket_number`) and a `recap_link` to the matching CourtListener
  // docket — the identity the import keys a CivilCase on (ADR 0028). Cached by
  // case id so a case naming several agencies is fetched once. `docket_entries`
  // (every filing) is dropped — bulky and unused.
  // The next page to read, or "" at the end. A next link that repeats a page
  // already read, or leaves the API, fails that agency's search (the design's
  // reading of rulings G and K).
  const nextPage = (url: string, next: string, seen: Set<string>): string => {
    if (
      next !== "" &&
      (seen.has(next) ||
        !URL.canParse(next) ||
        new URL(next).origin !== new URL(API).origin)
    )
      throw new ClearinghouseCallError(
        `clearinghouse: ${url} gives an unusable next page: ${next}`,
      );
    return next;
  };

  const docketCache = new Map<string, Record<string, unknown>[]>();
  const docketsForCase = async (
    caseId: string,
  ): Promise<Record<string, unknown>[]> => {
    const cached = docketCache.get(caseId);
    if (cached !== undefined) return cached;
    // Every page of the list is read, as the search's pages are (owner,
    // 2026-12-22).
    const rows: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let url = `${API}/cases/${encodeURIComponent(caseId)}/dockets/`;
    while (url !== "") {
      seen.add(url);
      const fits = docketsAnswer.safeParse(await fetchJson(url));
      if (!fits.success)
        throw new ClearinghouseCallError(
          `clearinghouse: the dockets answer for ${url} does not have the expected shape (${zodProblems(fits.error)}).`,
        );
      if (Array.isArray(fits.data)) {
        rows.push(...fits.data);
        break;
      }
      rows.push(...fits.data.results);
      url = nextPage(url, str(fits.data.next), seen);
    }
    const dockets = rows.map(({ docket_entries: _ignored, ...rest }) => rest);
    docketCache.set(caseId, dockets);
    return dockets;
  };

  const casesForAgency = async (
    name: string,
    stateId: number,
  ): Promise<Record<string, unknown>[]> => {
    const cases: Record<string, unknown>[] = [];
    const params = new URLSearchParams({
      text: name,
      state: String(stateId),
      case_type: String(POLICING_CASE_TYPE),
    });
    let url = `${API}/cases/?${params.toString()}`;
    // The pages already read, for nextPage.
    const seen = new Set<string>();
    while (url !== "") {
      seen.add(url);
      const fits = searchPage.safeParse(await fetchJson(url));
      if (!fits.success)
        throw new ClearinghouseCallError(
          `clearinghouse: the search answer for ${url} does not have the expected shape (${zodProblems(fits.error)}).`,
        );
      const page: Record<string, unknown>[] = fits.data.results;
      const body = fits.data;
      // A case with no ID cannot be asked for its dockets: that agency's
      // search fails, the others still run, and the acquire fails at its end
      // (owner, 2026-12-22).
      const noId = page.find((civilCase) => str(civilCase.id).trim() === "");
      if (noId !== undefined)
        throw new ClearinghouseCallError(
          `clearinghouse: ${url} has a case with no ID: ${JSON.stringify(noId)}.`,
        );
      cases.push(...page);
      url = nextPage(url, str(body.next), seen);
    }
    for (const civilCase of cases) {
      civilCase.dockets = await docketsForCase(str(civilCase.id).trim());
    }
    return cases;
  };

  let searched = 0;
  // Each agency whose search had a failed call, with the error.
  const failures: string[] = [];
  let agenciesWithCases = 0;
  let totalCases = 0;
  // Page every agency into memory first, so the long, throttled search phase below
  // does not hold a DB connection open across it — a DB restart mid-run would
  // otherwise drop the idle connection. The agency list is only a few thousand rows.
  const agencyRecords: Awaited<ReturnType<typeof data.agencies>>["items"] = [];
  // One date for every page, so a run that crosses midnight UTC pages one
  // selection.
  const selectedOn = new Date().toISOString().slice(0, 10);
  let cursor: string | undefined;
  do {
    const page = await data.agencies({
      selectedOn,
      cursor,
      limit: 50,
    });
    agencyRecords.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);

  const total = agencyRecords.length;
  let processed = 0;
  log.info(`clearinghouse: searching ${total} agencies`);
  for (const record of agencyRecords) {
    processed += 1;
    // A periodic X/Y heartbeat instead of a line per agency: most agencies have
    // no cases, so per-agency logging is thousands of lines of noise.
    if (processed % 200 === 0 || processed === total) {
      log.info(
        `clearinghouse: ${processed}/${total} agencies searched, ${totalCases} case(s) so far`,
      );
    }
    const agencyName = record.name.trim();
    if (agencyName === "") {
      throw new Error(
        `net/clearinghouse/api: agency ${record.agencyId} has a blank name.`,
      );
    }
    const stateId = CLEARINGHOUSE_STATE_ID[record.state.toUpperCase()];
    if (stateId === undefined) {
      throw new Error(
        `net/clearinghouse/api: agency ${record.agencyId} has a state the Clearinghouse has no ID for: ${JSON.stringify(record.state)}.`,
      );
    }
    let cases: Record<string, unknown>[];
    try {
      cases = await casesForAgency(agencyName, stateId);
    } catch (error) {
      // Any other error stops the acquire at once.
      if (!(error instanceof ClearinghouseCallError)) throw error;
      const { message } = error;
      failures.push(`${agencyName} (${record.agencyId}): ${message}`);
      log.info(
        `clearinghouse: ${agencyName} (${record.agencyId}) — search failed (${message}).`,
      );
      continue;
    }
    searched += 1;
    totalCases += cases.length;
    if (cases.length > 0) agenciesWithCases += 1;
    await writeFile(
      // codeql[js/http-to-file-access] This raw API snapshot is the intended acquisition artifact; the agency ID in the filename is percent-encoded and transforms parse JSON without executing it.
      path.join(sourceDir, `${encodeURIComponent(record.agencyId)}.cases.json`),
      JSON.stringify(
        {
          agency: {
            id: record.agencyId,
            name: agencyName,
            state: record.state,
          },
          cases,
        },
        null,
        2,
      ),
    );
    // Only the agencies that actually have cases are worth a line.
    if (cases.length > 0) {
      log.info(
        `clearinghouse: ${agencyName} — ${cases.length} case(s) [${processed}/${total}]`,
      );
    }
  }

  log.info(
    `clearinghouse: ${totalCases} case(s) across ${agenciesWithCases} of ${searched} agencies searched; ` +
      `${failures.length} failed.`,
  );
  if (failures.length > 0)
    throw new Error(
      `net/clearinghouse/api: ${failures.length} agency search(es) failed, so those agencies have no cases file. Running the acquire again searches every agency:\n${failures.join("\n")}`,
    );
};
