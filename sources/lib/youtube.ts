// A small YouTube Data API v3 client for the video-coverage sources (issue #52).
// Network access is injected (`fetchJson` for the Data API) so a source's acquire
// wires the real, keyed, retrying fetch and tests inject fakes — the client itself
// is deterministic.

import { z } from "zod";
import { zodProblems } from "../../src/shared/zod-problems.js";

// The shape of every field read from a Data API answer. A field that is
// missing or null holds no data; one of another type is a changed shape
// (owner, 2026-12-22: response shapes are validated with zod; a changed shape
// never fails silently). A channel answer that does not fit stops the acquire.
// A search answer that does not fit fails only that agency's search, and the
// acquire fails at its end (owner, 2026-12-22).
const channelsAnswer = z
  .object({
    items: z
      .array(z.object({ id: z.string().nullish() }).passthrough())
      .nullish(),
  })
  .passthrough();
const searchAnswer = z
  .object({
    items: z.array(
      z
        .object({
          id: z
            .object({ videoId: z.string().nullish() })
            .passthrough()
            .nullish(),
          // A hit with no title, or a blank one, does not fit (the design's reading of the 2026-12-22 zod rule); the other
          // snippet fields may be missing and then hold no data.
          snippet: z
            .object({
              title: z.string().regex(/\S/, "blank"),
              description: z.string().nullish(),
              publishedAt: z.string().nullish(),
              channelId: z.string().nullish(),
            })
            .passthrough(),
        })
        .passthrough(),
    ),
    nextPageToken: z.string().nullish(),
  })
  .passthrough();

export type YoutubeSearchHit = {
  videoId: string;
  title: string;
  description: string;
  publishedAt: string;
  channelId: string;
  url: string;
};

export type DateWindow = { publishedAfter?: string; publishedBefore?: string };

export type YoutubeApi = {
  /** The immutable channel id for a handle like `@PoliceActivity`, or null. */
  resolveChannelId(handle: string): Promise<string | null>;
  /** Every hit of a search within a channel, optionally date-bounded; at the API limit of 500 videos it stops paging and returns the hits it read. */
  searchChannelVideos(
    channelId: string,
    query: string,
    window?: DateWindow,
  ): Promise<YoutubeSearch>;
};

/**
 * A search's hits. `limit` means the search reached the API's limit of 500
 * videos and stopped paging; it is still a successful search (owner,
 * 2026-12-22).
 */
export type YoutubeSearch =
  | { kind: "complete"; hits: YoutubeSearchHit[] }
  | { kind: "limit"; hits: YoutubeSearchHit[] };

function str(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Thrown when a search answer does not fit its shape. It fails only that
 * search; the acquire fails at its end (owner, 2026-12-22).
 */
export class YoutubeShapeError extends Error {}

/**
 * Thrown when the YouTube quota is exhausted: no later search is made, and the
 * acquire fails at its end (ruling K).
 */
export class YoutubeQuotaError extends Error {}

// A YouTube quota/rate signal, in either shape Google uses: the older 403 with a
// `reason` (quotaExceeded/dailyLimitExceeded — daily budget spent) and the newer
// 429 RESOURCE_EXHAUSTED with `reason: rateLimitExceeded` (Search Queries limit).
// Both stop every later search, and the acquire fails at its end (ruling K),
// rather than skip-and-retry the next agency, which would just hammer the same
// exhausted quota.
const QUOTA_REASONS = new Set([
  "quotaExceeded",
  "dailyLimitExceeded",
  "rateLimitExceeded",
  "userRateLimitExceeded",
]);

/** True when a body reports the quota is spent (403 daily or 429 rate-limit). */
export function isQuotaExhaustedBody(body: unknown): boolean {
  const error = record(record(body).error);
  if (str(error.status) === "RESOURCE_EXHAUSTED") return true;
  const errors = error.errors;
  return (Array.isArray(errors) ? errors : []).some((entry) =>
    QUOTA_REASONS.has(str(record(entry).reason)),
  );
}

// The next midnight Pacific (America/Los_Angeles) as a YYYY-MM-DD date — when the
// YouTube DAILY quota resets. DST-aware via Intl; the response carries no reset
// timestamp, so it is computed, not read.
function nextPacificResetDate(now: Date): string {
  const pacificToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
  }).format(now);
  const [year, month, day] = pacificToday.split("-").map(Number);
  const tomorrow = new Date(Date.UTC(year, month - 1, day + 1));
  return new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(tomorrow);
}

/**
 * A human hint about when an exhausted quota resets, chosen by the error's reason
 * — the daily budget resets at midnight Pacific; the per-minute Search cap resets
 * within a minute (but persistent failures mean the daily budget is spent/too
 * low). Google returns no reset timestamp, so the daily time is computed.
 */
export function quotaResetHint(body: unknown, now: Date): string {
  const error = record(record(body).error);
  const reasons = (Array.isArray(error.errors) ? error.errors : []).map(
    (entry) => str(record(entry).reason),
  );
  const isDaily = reasons.some(
    (reason) => reason === "quotaExceeded" || reason === "dailyLimitExceeded",
  );
  if (isDaily) {
    return `daily quota — resets at 00:00 America/Los_Angeles (${nextPacificResetDate(now)})`;
  }
  return `per-minute Search cap — resets within ~60s, but persistent failures mean the project's daily Search quota is spent or too low: raise it in the Cloud console or wait for the 00:00 America/Los_Angeles reset (${nextPacificResetDate(now)})`;
}

// https://developers.google.com/youtube/v3/docs/search/list (channelId): a
// search with channelId and type=video returns at most 500 videos.
const CHANNEL_SEARCH_VIDEO_LIMIT = 500;

export function videoUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export const DATA_API_BASE = "https://www.googleapis.com/youtube/v3";

// www.youtube.com/robots.txt disallows /api/, so this client only calls the keyed Data API (INS-72).
export function assertDataApiUrl(url: string): string {
  if (!url.startsWith(`${DATA_API_BASE}/`)) {
    throw new Error(
      `youtube: refusing to request ${url}; this client may only call ${DATA_API_BASE}.`,
    );
  }
  return url;
}

export function createYoutubeApi(deps: {
  fetchJson: (url: string) => Promise<Record<string, unknown>>;
}): YoutubeApi {
  const api = DATA_API_BASE;
  const fetchJson = (url: string): Promise<Record<string, unknown>> =>
    deps.fetchJson(assertDataApiUrl(url));

  return {
    async resolveChannelId(handle) {
      const clean = handle.replace(/^@/, "");
      const body = await fetchJson(
        `${api}/channels?part=id&forHandle=${encodeURIComponent(clean)}`,
      );
      const fits = channelsAnswer.safeParse(body);
      if (!fits.success)
        throw new Error(
          `YouTube channel lookup for ${JSON.stringify(handle)} does not have the expected shape (${zodProblems(fits.error)}).`,
        );
      const id = (fits.data.items?.[0]?.id ?? "").trim();
      return id === "" ? null : id;
    },

    async searchChannelVideos(channelId, query, window = {}) {
      const params = new URLSearchParams({
        part: "snippet",
        channelId,
        q: query,
        type: "video",
        maxResults: "50",
        order: "date",
      });
      if (window.publishedAfter !== undefined)
        params.set("publishedAfter", window.publishedAfter);
      if (window.publishedBefore !== undefined)
        params.set("publishedBefore", window.publishedBefore);
      const hits: YoutubeSearchHit[] = [];
      const seen = new Set<string>();
      let received = 0;
      let pageToken = "";
      const tokens = new Set<string>();
      do {
        if (pageToken !== "") params.set("pageToken", pageToken);
        const fits = searchAnswer.safeParse(
          await fetchJson(`${api}/search?${params.toString()}`),
        );
        if (!fits.success) {
          throw new YoutubeShapeError(
            `YouTube search for ${JSON.stringify(query)} in channel ${channelId} does not have the expected shape (${zodProblems(fits.error)}).`,
          );
        }
        const body = fits.data;
        for (const item of body.items) {
          received += 1;
          const videoId = (item.id?.videoId ?? "").trim();
          // A hit with no video ID is an answer that does not fit its shape
          // (owner, 2026-12-22).
          if (videoId === "") {
            throw new YoutubeShapeError(
              `YouTube search for ${JSON.stringify(query)} in channel ${channelId} returned a hit with no video ID.`,
            );
          }
          if (seen.has(videoId)) continue;
          seen.add(videoId);
          const snippet = item.snippet;
          hits.push({
            videoId,
            title: snippet.title,
            description: snippet.description ?? "",
            publishedAt: snippet.publishedAt ?? "",
            channelId: snippet.channelId ?? channelId,
            url: videoUrl(videoId),
          });
        }
        pageToken = body.nextPageToken ?? "";
        // A repeated token would page forever and use up the quota for
        // every later search, so it fails this search.
        if (pageToken !== "" && tokens.has(pageToken))
          throw new YoutubeShapeError(
            `YouTube search for ${JSON.stringify(query)} in channel ${channelId} gave the next-page token ${JSON.stringify(pageToken)} twice.`,
          );
        tokens.add(pageToken);
        // Only a search with more pages past the limit is cut off.
        if (received >= CHANNEL_SEARCH_VIDEO_LIMIT && pageToken !== "")
          return { kind: "limit", hits };
      } while (pageToken !== "");
      return { kind: "complete", hits };
    },
  };
}
