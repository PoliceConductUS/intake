import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AcquireAgencyRecord,
  AcquireDeps,
  SourceAcquire,
} from "../../../../src/cli/transform/source-transform.js";
import {
  createYoutubeApi,
  isQuotaExhaustedBody,
  quotaResetHint,
  YoutubeQuotaError,
  YoutubeShapeError,
} from "../../../lib/youtube.js";
import {
  loadVideoCache,
  mergedVideos,
  nextYearToAcquire,
  saveVideoCache,
  type AcquiredVideo,
  type AgencyVideoCacheEntry,
} from "./video-cache.js";
import { bodyExcerpt } from "../../../lib/body-excerpt.js";

const CHANNEL_HANDLE = "@PoliceActivity";
const MAX_RETRIES = 5;
const MAX_BACKOFF_MS = 60_000;
// Be gentle: a small pause between agency searches (we are in no rush).
const POLITE_DELAY_MS = 250;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function agencyQuery(name: string, place: string): string {
  return [name, place]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A call to the YouTube Data API that failed: no answer, or an error status
 * after its retries. After a failed call or a `YoutubeShapeError`, the acquire
 * goes on with the next agency. After a `YoutubeQuotaError`, no later agency is
 * searched. Either way the acquire fails at its end, naming the agency-year.
 */
class YoutubeCallError extends Error {}

export const acquire: SourceAcquire = async ({
  sourceDir,
  state,
  env,
  data,
  logger,
}: AcquireDeps) => {
  const log = logger ?? { info() {} };
  const apiKey = env.YOUTUBE_API_KEY;
  if (apiKey === undefined || apiKey.trim() === "") {
    throw new Error(
      "com/youtube/policeactivity: YOUTUBE_API_KEY is required to search the channel.",
    );
  }
  // Backfill window: the current year by default; prod widens it (e.g. 5 years)
  // via YOUTUBE_MIN_YEAR. Each run searches one year per agency.
  const currentYear = new Date().getFullYear();
  const minYear = env.YOUTUBE_MIN_YEAR;
  const floorYear = minYear === undefined ? currentYear : Number(minYear);
  if (
    minYear !== undefined &&
    (minYear.trim() === "" || !Number.isInteger(floorYear))
  ) {
    throw new Error(
      `com/youtube/policeactivity: YOUTUBE_MIN_YEAR is not a year: ${JSON.stringify(minYear)}.`,
    );
  }
  await mkdir(sourceDir, { recursive: true });
  const apiLogPath = path.join(sourceDir, ".api-calls.jsonl");

  const fetchJson = async (url: string): Promise<Record<string, unknown>> => {
    const keyed = `${url}${url.includes("?") ? "&" : "?"}key=${apiKey}`;
    for (let attempt = 0; ; attempt += 1) {
      // A request with no answer, or an answer whose body cannot be read, is
      // a failed call.
      let response: Response;
      let text: string;
      try {
        response = await fetch(keyed);
        text = await response.text();
      } catch (error) {
        throw new YoutubeCallError(
          `com/youtube/policeactivity: no answer for ${url}: ${errorMessage(error)}`,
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
        `${JSON.stringify({ at: new Date().toISOString(), url, status: response.status, body })}\n`,
      );
      if (response.ok) {
        if (typeof body !== "object" || body === null) {
          // Fails only this search (owner, 2026-12-22).
          throw new YoutubeCallError(
            `com/youtube/policeactivity: ${response.status} for ${url} is not a JSON object.`,
          );
        }
        return body as Record<string, unknown>;
      }
      if (isQuotaExhaustedBody(body)) {
        throw new YoutubeQuotaError(
          `com/youtube/policeactivity: YouTube quota exhausted (${response.status}); ${quotaResetHint(body, new Date())}. Stopping (resumes next run).`,
        );
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= MAX_RETRIES) {
        throw new YoutubeCallError(
          `com/youtube/policeactivity: ${response.status} for ${url}: ${bodyExcerpt(body)}`,
        );
      }
      const waitMs = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt);
      log.info(
        `com/youtube/policeactivity: ${response.status}; retrying in ${Math.round(waitMs / 1000)}s (attempt ${attempt + 1}/${MAX_RETRIES}).`,
      );
      await sleep(waitMs);
    }
  };
  const youtube = createYoutubeApi({ fetchJson });
  // Every search needs the channel, so a channel lookup that fails (a
  // changed shape included) stops the acquire at once; only a failed agency
  // search waits for the end (owner, 2026-12-22).
  const channelId = await youtube.resolveChannelId(CHANNEL_HANDLE);
  if (channelId === null) {
    throw new Error(
      `com/youtube/policeactivity: could not resolve channel id for ${CHANNEL_HANDLE}.`,
    );
  }
  await writeFile(
    path.join(sourceDir, "channel.json"),
    JSON.stringify({ handle: CHANNEL_HANDLE, channelId }, null, 2),
  );

  const cache = await loadVideoCache(state);
  const nowIso = new Date().toISOString();
  let searched = 0;
  let upToDate = 0;
  // Each agency-year whose search call failed, with the error.
  const failures: string[] = [];
  // The agency-year whose search hit the quota, and each one after it that was
  // not searched.
  let quotaStopped: string | undefined;
  const notSearched: string[] = [];
  let quotaHit = false;

  const agencies: AcquireAgencyRecord[] = [];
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
    for (const record of page.items) {
      if (record.name.trim() === "") {
        throw new Error(
          `com/youtube/policeactivity: agency ${record.agencyId} has a blank name.`,
        );
      }
      agencies.push(record);
    }
    cursor = page.nextCursor;
  } while (cursor !== undefined);

  // Under the search quota a run reaches only some agencies: a year never
  // searched goes first, then the years searched longest ago.
  const planned = agencies
    .map((agency) => {
      const entry: AgencyVideoCacheEntry = cache.agencies[agency.agencyId] ?? {
        years: {},
      };
      const year = nextYearToAcquire(entry, floorYear, currentYear);
      const lastSearchedAt =
        year === null ? "" : (entry.years[String(year)]?.searchedAt ?? "");
      return { agency, entry, year, lastSearchedAt };
    })
    .sort((a, b) =>
      a.lastSearchedAt < b.lastSearchedAt
        ? -1
        : a.lastSearchedAt > b.lastSearchedAt
          ? 1
          : 0,
    );

  for (const { agency, entry, year } of planned) {
    const agencyName = agency.name.trim();
    const place = agency.place ?? "";
    let searchFailure: { year: number; error: string } | undefined;

    if (year === null) {
      upToDate += 1;
    } else if (quotaHit) {
      notSearched.push(`${agencyName} (${agency.agencyId}) ${year}`);
    } else {
      let videos: AcquiredVideo[] | undefined;
      try {
        const search = await youtube.searchChannelVideos(
          channelId,
          agencyQuery(agencyName, place),
          {
            publishedAfter: `${year}-01-01T00:00:00Z`,
            publishedBefore: `${year + 1}-01-01T00:00:00Z`,
          },
        );
        videos = search.hits;
        // A search at the API's 500-video limit stops paging, keeps what it
        // read, and is a successful search (owner, 2026-12-22).
        if (search.kind === "limit")
          log.info(
            `com/youtube/policeactivity: ${agencyName} (${agency.agencyId}) ${year} — reached the YouTube API's 500-video limit; kept the ${videos.length} video(s) read.`,
          );
      } catch (error) {
        // Quota exhausted stops every later search (each would fail the same
        // way); a failed call is one agency's, left uncached so a later run
        // retries it, and so is an answer that does not fit its shape (owner,
        // 2026-12-22). Any other error stops the acquire at once.
        if (
          !(error instanceof YoutubeQuotaError) &&
          !(error instanceof YoutubeCallError) &&
          !(error instanceof YoutubeShapeError)
        )
          throw error;
        searchFailure = { year, error: errorMessage(error) };
        if (error instanceof YoutubeQuotaError) {
          quotaHit = true;
          quotaStopped = `${agencyName} (${agency.agencyId}) ${year}`;
          log.info(error.message);
        } else {
          failures.push(
            `${agencyName} (${agency.agencyId}) ${year}: ${searchFailure.error}`,
          );
          log.info(
            `com/youtube/policeactivity: ${agencyName} (${agency.agencyId}) ${year} — search failed (${searchFailure.error}).`,
          );
        }
      }
      if (videos !== undefined) {
        entry.years[String(year)] = { searchedAt: nowIso, videos };
        cache.agencies[agency.agencyId] = entry;
        await saveVideoCache(state, cache);
        searched += 1;
        log.info(
          `com/youtube/policeactivity: ${agencyName} (${agency.agencyId}) ${year} — ${videos.length} video(s) [searched ${searched}]`,
        );
        await sleep(POLITE_DELAY_MS);
      }
    }

    if (Object.keys(entry.years).length === 0) continue;
    await writeFile(
      path.join(
        sourceDir,
        `${encodeURIComponent(agency.agencyId)}.videos.json`,
      ),
      JSON.stringify(
        {
          agency: {
            id: agency.agencyId,
            name: agencyName,
            state: agency.state,
            county: agency.county ?? "",
            place,
          },
          channelId,
          videos: mergedVideos(entry),
          ...(searchFailure === undefined ? {} : { searchFailure }),
        },
        null,
        2,
      ),
    );
  }

  log.info(
    `com/youtube/policeactivity: ${searched} agency-years searched, ${upToDate} with no year to search from ${floorYear}, ${failures.length} failed, ${notSearched.length} not searched after the quota stop${quotaHit ? ", stopped on quota" : ""}. state=${state}`,
  );
  const quotaSkipped =
    quotaStopped === undefined ? [] : [quotaStopped, ...notSearched];
  const problems = [
    ...(failures.length === 0
      ? []
      : [
          `com/youtube/policeactivity: ${failures.length} agency search(es) failed, so those agency-years were not searched. Running the acquire again searches them:`,
          ...failures,
        ]),
    ...(quotaSkipped.length === 0
      ? []
      : [
          `com/youtube/policeactivity: the YouTube quota ran out, so ${quotaSkipped.length} agency-year(s) were not searched. Running the acquire again after the quota resets searches them:`,
          ...quotaSkipped,
        ]),
  ];
  if (problems.length > 0) throw new Error(problems.join("\n"));
};
