import { describe, it, expect } from "vitest";
import {
  assertDataApiUrl,
  createYoutubeApi,
  isQuotaExhaustedBody,
  quotaResetHint,
} from "../../../sources/lib/youtube.js";

describe("isQuotaExhaustedBody", () => {
  it("detects a quotaExceeded / dailyLimitExceeded 403 body", () => {
    expect(
      isQuotaExhaustedBody({
        error: { errors: [{ reason: "quotaExceeded" }] },
      }),
    ).toBe(true);
    expect(
      isQuotaExhaustedBody({
        error: { errors: [{ reason: "dailyLimitExceeded" }] },
      }),
    ).toBe(true);
  });

  it("detects the 429 rate-limit / RESOURCE_EXHAUSTED body", () => {
    // Verbatim shape logged by search.list when the Search Queries quota is hit.
    expect(
      isQuotaExhaustedBody({
        error: {
          code: 429,
          message:
            "Quota exceeded for quota metric 'Search Queries' and limit 'Search Queries per minute'.",
          errors: [{ reason: "rateLimitExceeded", domain: "global" }],
          status: "RESOURCE_EXHAUSTED",
        },
      }),
    ).toBe(true);
    // status alone is enough, even without a recognized reason.
    expect(
      isQuotaExhaustedBody({ error: { status: "RESOURCE_EXHAUSTED" } }),
    ).toBe(true);
  });

  it("names the next Pacific-midnight reset date, by reason", () => {
    // 2026-08-26T12:00Z is 2026-08-26 in Pacific (PDT), so the daily quota resets
    // the next Pacific midnight, 2026-08-27. Oracle: the calendar date after the
    // Pacific date of `now`, independent of the formatter under test.
    const now = new Date("2026-08-26T12:00:00Z");
    expect(
      quotaResetHint({ error: { errors: [{ reason: "quotaExceeded" }] } }, now),
    ).toBe("daily quota — resets at 00:00 America/Los_Angeles (2026-08-27)");

    const rate = quotaResetHint(
      { error: { errors: [{ reason: "rateLimitExceeded" }] }, status: 429 },
      now,
    );
    expect(rate).toContain("per-minute Search cap");
    expect(rate).toContain("2026-08-27");
  });

  it("is false for other errors and non-error bodies", () => {
    expect(
      isQuotaExhaustedBody({ error: { errors: [{ reason: "badRequest" }] } }),
    ).toBe(false);
    expect(isQuotaExhaustedBody({ items: [] })).toBe(false);
    expect(isQuotaExhaustedBody("nope")).toBe(false);
  });
});

function apiWith(jsonByUrl: Record<string, unknown>) {
  const jsonCalls: string[] = [];
  const api = createYoutubeApi({
    fetchJson: async (url) => {
      jsonCalls.push(url);
      const key = Object.keys(jsonByUrl).find((k) => url.includes(k));
      return (key === undefined ? {} : jsonByUrl[key]) as Record<
        string,
        unknown
      >;
    },
  });
  return { api, jsonCalls };
}

describe("youtube api client", () => {
  it("resolves a channel id from a handle", async () => {
    const { api } = apiWith({
      "channels?part=id&forHandle=PoliceActivity": {
        items: [{ id: "UCpa123" }],
      },
    });
    expect(await api.resolveChannelId("@PoliceActivity")).toBe("UCpa123");
  });

  it("returns null when the handle resolves to no channel", async () => {
    const { api } = apiWith({ "channels?part=id": { items: [] } });
    expect(await api.resolveChannelId("@Nope")).toBeNull();
  });

  const hit = (videoId: string) => ({
    id: { videoId },
    snippet: {
      title: `T-${videoId}`,
      description: `D-${videoId}`,
      publishedAt: "2024-06-01T00:00:00Z",
      channelId: "UCpa123",
    },
  });

  it("pages a date-bounded search through nextPageToken and de-duplicates its hits", async () => {
    const { api, jsonCalls } = apiWith({
      "pageToken=PT3": { items: [hit("v4")] },
      "pageToken=PT2": { items: [hit("v2"), hit("v3")], nextPageToken: "PT3" },
      "channelId=UCpa123": {
        items: [hit("v1"), hit("v1"), hit("v2")],
        nextPageToken: "PT2",
      },
    });

    const { kind, hits } = await api.searchChannelVideos(
      "UCpa123",
      "Irving Police",
      {
        publishedAfter: "2024-01-01T00:00:00Z",
        publishedBefore: "2025-01-01T00:00:00Z",
      },
    );

    const searchCalls = jsonCalls.filter((u) => u.includes("/search?"));
    expect(searchCalls).toHaveLength(3);
    expect(searchCalls[0]).not.toContain("pageToken");
    expect(searchCalls[1]).toContain("pageToken=PT2");
    expect(searchCalls[2]).toContain("pageToken=PT3");
    for (const call of searchCalls) {
      expect(call).toContain("maxResults=50");
      expect(call).toContain("publishedAfter=2024-01-01T00%3A00%3A00Z");
      expect(call).toContain("publishedBefore=2025-01-01T00%3A00%3A00Z");
    }
    expect(kind).toBe("complete");
    expect(hits.map((h) => h.videoId)).toEqual(["v1", "v2", "v3", "v4"]);
    expect(hits[0]).toEqual({
      videoId: "v1",
      title: "T-v1",
      description: "D-v1",
      publishedAt: "2024-06-01T00:00:00Z",
      channelId: "UCpa123",
      url: "https://www.youtube.com/watch?v=v1",
    });
  });

  it("stops paging at the API limit of 500 videos and keeps the videos it read (owner, 2026-12-22)", async () => {
    let page = 0;
    const api = createYoutubeApi({
      fetchJson: async () => {
        page += 1;
        return {
          items: Array.from({ length: 50 }, (_, i) => hit(`p${page}-${i}`)),
          nextPageToken: `PT${page + 1}`,
        };
      },
    });

    const result = await api.searchChannelVideos("UCpa123", "Houston Police");
    expect(result.kind).toBe("limit");
    expect(result.hits).toHaveLength(500);
    expect(page).toBe(10);
  });
  it("a search that ends at exactly 500 videos is complete", async () => {
    let page = 0;
    const api = createYoutubeApi({
      fetchJson: async () => {
        page += 1;
        return {
          items: Array.from({ length: 50 }, (_, i) => hit(`p${page}-${i}`)),
          ...(page < 10 ? { nextPageToken: `PT${page + 1}` } : {}),
        };
      },
    });
    const result = await api.searchChannelVideos("UCpa123", "Houston Police");
    expect(result.kind).toBe("complete");
    expect(result.hits).toHaveLength(500);
  });

  it("a hit whose video ID is only spaces has no video ID", async () => {
    const api = createYoutubeApi({
      fetchJson: async () => ({ items: [hit("   ")] }),
    });
    await expect(
      api.searchChannelVideos("UCpa123", "Irving Police"),
    ).rejects.toThrow(/no video ID/);
  });

  it("throws on a search hit with no video id", async () => {
    const { api } = apiWith({
      "channelId=UCpa123": { items: [{ id: {}, snippet: { title: "T" } }] },
    });
    await expect(
      api.searchChannelVideos("UCpa123", "Irving Police"),
    ).rejects.toThrow(/Irving Police.*no video ID/);
  });

  it("throws on a search response with no items list", async () => {
    const { api } = apiWith({ "channelId=UCpa123": { kind: "other" } });
    await expect(
      api.searchChannelVideos("UCpa123", "Irving Police"),
    ).rejects.toThrow(
      /Irving Police.*does not have the expected shape \(items: /,
    );
  });

  it.each([
    [
      "a video ID that is a number",
      { id: { videoId: 7 } },
      "items.0.id.videoId",
    ],
    [
      "a title that is a number",
      { id: { videoId: "v1" }, snippet: { title: 7 } },
      "items.0.snippet.title",
    ],
    [
      "a description that is a number",
      { id: { videoId: "v1" }, snippet: { title: "T", description: 7 } },
      "items.0.snippet.description",
    ],
    [
      "a published date that is a number",
      { id: { videoId: "v1" }, snippet: { title: "T", publishedAt: 20230501 } },
      "items.0.snippet.publishedAt",
    ],
    [
      "a channel ID that is a number",
      { id: { videoId: "v1" }, snippet: { title: "T", channelId: 7 } },
      "items.0.snippet.channelId",
    ],
  ])(
    "throws naming the field on a search hit with %s (owner, 2026-12-22)",
    async (_kind, item, field) => {
      const { api } = apiWith({ "channelId=UCpa123": { items: [item] } });
      await expect(
        api.searchChannelVideos("UCpa123", "Irving Police"),
      ).rejects.toThrow(
        `YouTube search for "Irving Police" in channel UCpa123 does not have the expected shape (${field}: `,
      );
    },
  );

  it.each([
    [
      "no title",
      { id: { videoId: "v1" }, snippet: {} },
      "items.0.snippet.title",
    ],
    ["no snippet", { id: { videoId: "v1" } }, "items.0.snippet"],
    [
      "a blank title",
      { id: { videoId: "v1" }, snippet: { title: "" } },
      "items.0.snippet.title",
    ],
    [
      "a title of spaces",
      { id: { videoId: "v1" }, snippet: { title: "   " } },
      "items.0.snippet.title",
    ],
  ])(
    "throws on a search hit with %s: a missing title is a changed shape, never saved as blank (owner, 2026-12-22)",
    async (_kind, item, field) => {
      const { api } = apiWith({ "channelId=UCpa123": { items: [item] } });
      await expect(
        api.searchChannelVideos("UCpa123", "Irving Police"),
      ).rejects.toThrow(
        `YouTube search for "Irving Police" in channel UCpa123 does not have the expected shape (${field}: `,
      );
    },
  );

  it("throws when a search answer repeats a next-page token, so a loop of pages cannot use up the quota", async () => {
    const { api } = apiWith({
      "channelId=UCpa123": { items: [], nextPageToken: "PT2" },
    });
    await expect(
      api.searchChannelVideos("UCpa123", "Irving Police"),
    ).rejects.toThrow(
      'YouTube search for "Irving Police" in channel UCpa123 gave the next-page token "PT2" twice.',
    );
  });

  it("throws on a search answer whose next-page token is a number", async () => {
    const { api } = apiWith({
      "channelId=UCpa123": { items: [], nextPageToken: 7 },
    });
    await expect(
      api.searchChannelVideos("UCpa123", "Irving Police"),
    ).rejects.toThrow(/does not have the expected shape \(nextPageToken: /);
  });

  it("throws on a channel answer whose channel ID is a number", async () => {
    const { api } = apiWith({
      "forHandle=PoliceActivity": { items: [{ id: 7 }] },
    });
    await expect(api.resolveChannelId("@PoliceActivity")).rejects.toThrow(
      'YouTube channel lookup for "@PoliceActivity" does not have the expected shape (items.0.id: ',
    );
  });
});

describe("assertDataApiUrl", () => {
  it("refuses a www.youtube.com URL and passes a Data API URL through", () => {
    expect(() =>
      assertDataApiUrl("https://www.youtube.com/api/timedtext?lang=en&v=v1"),
    ).toThrow(/refusing to request/);
    expect(
      assertDataApiUrl(
        "https://www.googleapis.com/youtube/v3/search?part=snippet",
      ),
    ).toBe("https://www.googleapis.com/youtube/v3/search?part=snippet");
  });
});
