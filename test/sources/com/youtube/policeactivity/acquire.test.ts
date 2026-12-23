import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";

// The count of call-log writes that succeed before the next one fails; unset,
// every write succeeds.
const callLog = vi.hoisted(() => ({
  writesBeforeFailure: undefined as number | undefined,
}));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    appendFile: async (...args: Parameters<typeof fs.appendFile>) => {
      if (callLog.writesBeforeFailure !== undefined) {
        if (callLog.writesBeforeFailure === 0)
          throw new Error("the call log cannot be written");
        callLog.writesBeforeFailure -= 1;
      }
      return fs.appendFile(...args);
    },
  };
});
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acquire } from "../../../../../sources/com/youtube/policeactivity/acquire.js";
import type {
  AcquireAgencyRecord,
  AcquireDataContext,
} from "../../../../../src/cli/transform/source-transform.js";
import { unusedServiceClients } from "../../../../shared/services/harness.js";

const tempDirs: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T12:00:00.000Z"));
});

afterEach(async () => {
  callLog.writesBeforeFailure = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});

function agency(
  agencyId: string,
  name: string,
  state: string,
  place: string,
): AcquireAgencyRecord {
  return {
    agencyId,
    name,
    state,
    county: null,
    earliestStart: null,
    alternateNames: [],
    place,
  };
}

function dataWith(agencies: AcquireAgencyRecord[]): AcquireDataContext {
  return {
    agencies: async () => ({ items: agencies }),
  } as unknown as AcquireDataContext;
}

function searchItem(videoId: string) {
  return {
    id: { videoId },
    snippet: {
      title: `Title ${videoId}`,
      description: `Description ${videoId}`,
      publishedAt: "2026-02-03T00:00:00Z",
      channelId: "UCpa",
    },
  };
}

type Reply = { status: number; body: unknown };

function stubFetch(handlers: { search: (url: URL, call: number) => Reply }) {
  const searches: URL[] = [];
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: string) => {
    requests.push(input);
    const url = new URL(input);
    let reply: Reply;
    if (url.pathname.endsWith("/channels")) {
      reply = { status: 200, body: { items: [{ id: "UCpa" }] } };
    } else if (url.pathname.endsWith("/search")) {
      searches.push(url);
      reply = handlers.search(url, searches.length);
    } else {
      throw new Error(`unexpected request ${input}`);
    }
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
  return Object.assign(searches, { requests });
}

async function run(
  agencies: AcquireAgencyRecord[],
  options: {
    env?: Record<string, string>;
    cache?: unknown;
    data?: AcquireDataContext;
  } = {},
) {
  const root = await mkdtemp(path.join(tmpdir(), "youtube-pa-acquire-"));
  tempDirs.push(root);
  return runIn(root, agencies, options);
}

// Runs the acquire in `root`, so a second call there is a later run on the
// same source state.
async function runIn(
  root: string,
  agencies: AcquireAgencyRecord[],
  options: {
    env?: Record<string, string>;
    cache?: unknown;
    data?: AcquireDataContext;
  } = {},
) {
  const sourceDir = path.join(root, "output");
  const state = path.join(root, "state");
  if (options.cache !== undefined) {
    await mkdir(state, { recursive: true });
    await writeFile(
      path.join(state, "video-cache.json"),
      JSON.stringify(options.cache),
    );
  }
  const logs: string[] = [];
  const result = acquire({
    clients: unusedServiceClients(),
    sourceDir,
    state,
    env: { YOUTUBE_API_KEY: "key", ...options.env },
    data: options.data ?? dataWith(agencies),
    logger: { info: (message) => logs.push(message) },
  });
  return {
    root,
    result,
    logs,
    files: async () =>
      (await readdir(sourceDir)).filter((f) => f.endsWith(".videos.json")),
    file: async (name: string) =>
      JSON.parse(await readFile(path.join(sourceDir, name), "utf8")),
    cache: async () =>
      JSON.parse(await readFile(path.join(state, "video-cache.json"), "utf8")),
  };
}

function cachedVideo(videoId: string) {
  return {
    videoId,
    title: `Title ${videoId}`,
    description: "",
    publishedAt: "2025-05-05T00:00:00Z",
    channelId: "UCpa",
    url: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

describe("com/youtube/policeactivity acquire", () => {
  it("throws on an agency with a blank name, naming the agency's ID", async () => {
    stubFetch({ search: () => ({ status: 200, body: { items: [] } }) });
    const { result } = await run([agency("sa-blank", "  ", "TX", "Irving")]);
    await expect(result).rejects.toThrow(
      "com/youtube/policeactivity: agency sa-blank has a blank name.",
    );
  });

  it.each(["abc", "", "2021.5"])(
    "throws on YOUTUBE_MIN_YEAR %j, naming the setting and its value",
    async (value) => {
      const searches = stubFetch({
        search: () => ({ status: 200, body: { items: [] } }),
      });
      const { result } = await run(
        [agency("sa-1", "Irving Police Department", "TX", "Irving")],
        { env: { YOUTUBE_MIN_YEAR: value } },
      );
      await expect(result).rejects.toThrow(
        `com/youtube/policeactivity: YOUTUBE_MIN_YEAR is not a year: ${JSON.stringify(value)}.`,
      );
      expect(searches).toHaveLength(0);
    },
  );

  it("keeps two agencies with one name in different states in separate cache entries and files named by agency ID", async () => {
    stubFetch({
      search: (_url, call) => ({
        status: 200,
        body: { items: [searchItem(call === 1 ? "vIL" : "vMO")] },
      }),
    });
    const { result, files, file, cache } = await run([
      agency("sa-il", "Springfield Police Department", "IL", "Springfield"),
      agency("sa/mo", "Springfield Police Department", "MO", "Springfield"),
    ]);
    await result;

    expect((await files()).sort()).toEqual([
      "sa%2Fmo.videos.json",
      "sa-il.videos.json",
    ]);
    const illinois = await file("sa-il.videos.json");
    expect(illinois.agency).toEqual({
      id: "sa-il",
      name: "Springfield Police Department",
      state: "IL",
      county: "",
      place: "Springfield",
    });
    expect(illinois.videos.map((v: { videoId: string }) => v.videoId)).toEqual([
      "vIL",
    ]);
    const missouri = await file("sa%2Fmo.videos.json");
    expect(missouri.agency.id).toBe("sa/mo");
    expect(missouri.agency.state).toBe("MO");
    expect(missouri.videos.map((v: { videoId: string }) => v.videoId)).toEqual([
      "vMO",
    ]);
    expect(Object.keys((await cache()).agencies).sort()).toEqual([
      "sa-il",
      "sa/mo",
    ]);
  });

  it("reads every page of agencies and searches the channel once for each agency, by its name and place", async () => {
    const searches = stubFetch({
      search: (url) => ({
        status: 200,
        body: {
          items: [
            searchItem(
              url.searchParams.get("q") === "Irving Police Department Irving"
                ? "vIrving"
                : "vPlano",
            ),
          ],
        },
      }),
    });
    const pages: unknown[] = [];
    const { result, files, file } = await run([], {
      data: {
        agencies: async (request: { cursor?: string }) => {
          pages.push(request);
          return request.cursor === undefined
            ? {
                items: [
                  agency("sa-1", "Irving Police Department", "TX", "Irving"),
                ],
                nextCursor: "page-2",
              }
            : {
                items: [
                  agency("sa-2", "Plano Police Department", "TX", "Plano"),
                ],
              };
        },
      } as unknown as AcquireDataContext,
    });
    await result;

    expect(pages).toEqual([
      { selectedOn: "2026-06-15", cursor: undefined, limit: 50 },
      { selectedOn: "2026-06-15", cursor: "page-2", limit: 50 },
    ]);
    expect(
      searches.map((url) => [
        url.searchParams.get("channelId"),
        url.searchParams.get("q"),
        url.searchParams.get("type"),
      ]),
    ).toEqual([
      ["UCpa", "Irving Police Department Irving", "video"],
      ["UCpa", "Plano Police Department Plano", "video"],
    ]);
    expect((await files()).sort()).toEqual([
      "sa-1.videos.json",
      "sa-2.videos.json",
    ]);
    const irving = await file("sa-1.videos.json");
    expect(irving.agency.id).toBe("sa-1");
    expect(irving.channelId).toBe("UCpa");
    expect(irving.videos.map((v: { videoId: string }) => v.videoId)).toEqual([
      "vIrving",
    ]);
    const plano = await file("sa-2.videos.json");
    expect(plano.agency.id).toBe("sa-2");
    expect(plano.videos.map((v: { videoId: string }) => v.videoId)).toEqual([
      "vPlano",
    ]);
  });

  it("writes the same agency file, with each video once, when a later run finds the channel unchanged", async () => {
    stubFetch({
      search: () => ({
        status: 200,
        body: { items: [searchItem("v1"), searchItem("v2")] },
      }),
    });
    const agencies = [
      agency("sa-1", "Irving Police Department", "TX", "Irving"),
    ];
    const first = await run(agencies);
    await first.result;
    const firstFile = await first.file("sa-1.videos.json");
    const firstCache = await first.cache();

    const second = await runIn(first.root, agencies);
    await second.result;

    expect(firstFile.videos.map((v: { videoId: string }) => v.videoId)).toEqual(
      ["v1", "v2"],
    );
    expect(await second.file("sa-1.videos.json")).toEqual(firstFile);
    expect(await second.cache()).toEqual(firstCache);
  });

  it("writes a video once when the searches of two years both return it", async () => {
    const searches = stubFetch({
      search: () => ({ status: 200, body: { items: [searchItem("v1")] } }),
    });
    const agencies = [
      agency("sa-1", "Irving Police Department", "TX", "Irving"),
    ];
    const options = { env: { YOUTUBE_MIN_YEAR: "2025" } };
    const first = await run(agencies, options);
    await first.result;
    const second = await runIn(first.root, agencies, options);
    await second.result;

    expect(
      searches.map((url) => url.searchParams.get("publishedAfter")),
    ).toEqual(["2026-01-01T00:00:00Z", "2025-01-01T00:00:00Z"]);
    expect(Object.keys((await second.cache()).agencies["sa-1"].years)).toEqual([
      "2025",
      "2026",
    ]);
    expect(
      (await second.file("sa-1.videos.json")).videos.map(
        (v: { videoId: string }) => v.videoId,
      ),
    ).toEqual(["v1"]);
  });

  it("requests only the YouTube Data API and saves each video without caption text", async () => {
    const { requests } = stubFetch({
      search: () => ({ status: 200, body: { items: [searchItem("v1")] } }),
    });
    const { result, file, logs } = await run([
      agency("sa-1", "Irving Police Department", "TX", "Irving"),
    ]);
    await result;

    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(new URL(request).origin).toBe("https://www.googleapis.com");
    }
    expect((await file("sa-1.videos.json")).videos).toEqual([
      {
        videoId: "v1",
        title: "Title v1",
        description: "Description v1",
        publishedAt: "2026-02-03T00:00:00Z",
        channelId: "UCpa",
        url: "https://www.youtube.com/watch?v=v1",
      },
    ]);
    expect(logs.join("\n")).not.toMatch(/caption/i);
  });

  it("writes the cached years of an agency whose search failed, with the failure in the file, and fails the acquire", async () => {
    stubFetch({ search: () => ({ status: 404, body: { error: {} } }) });
    const { result, file, logs, cache } = await run(
      [agency("sa-1", "Irving Police Department", "TX", "Irving")],
      {
        env: { YOUTUBE_MIN_YEAR: "2025" },
        cache: {
          agencies: {
            "sa-1": {
              years: {
                "2025": {
                  searchedAt: "2026-01-02T00:00:00.000Z",
                  videos: [cachedVideo("v2025")],
                },
              },
            },
          },
        },
      },
    );
    await expect(result).rejects.toThrow(
      /^com\/youtube\/policeactivity: 1 agency search\(es\) failed, so those agency-years were not searched\. Running the acquire again searches them:\nIrving Police Department \(sa-1\) 2026: .*404/,
    );

    const saved = await file("sa-1.videos.json");
    expect(saved.videos.map((v: { videoId: string }) => v.videoId)).toEqual([
      "v2025",
    ]);
    expect(saved.searchFailure.year).toBe(2026);
    expect(saved.searchFailure.error).toContain("404");
    expect(Object.keys((await cache()).agencies["sa-1"].years)).toEqual([
      "2025",
    ]);
    expect(logs.at(-1)).toContain("1 failed");
  });

  it("writes no file for an agency whose search failed and that has no cached year, and fails the acquire", async () => {
    stubFetch({ search: () => ({ status: 404, body: { error: {} } }) });
    const { result, files, logs } = await run([
      agency("sa-1", "Irving Police Department", "TX", "Irving"),
    ]);
    await expect(result).rejects.toThrow(
      /^com\/youtube\/policeactivity: 1 agency search\(es\) failed, so those agency-years were not searched\. Running the acquire again searches them:\nIrving Police Department \(sa-1\) 2026: .*404/,
    );
    expect(await files()).toEqual([]);
    expect(logs.at(-1)).toContain("1 failed");
  });

  it("searches the current year again and replaces its cached videos", async () => {
    const searches = stubFetch({
      search: () => ({ status: 200, body: { items: [searchItem("vNew")] } }),
    });
    const { result, cache } = await run(
      [agency("sa-1", "Irving Police Department", "TX", "Irving")],
      {
        cache: {
          agencies: {
            "sa-1": {
              years: {
                "2026": {
                  searchedAt: "2026-03-01T00:00:00.000Z",
                  videos: [],
                },
              },
            },
          },
        },
      },
    );
    await result;

    expect(searches).toHaveLength(1);
    expect(searches[0].searchParams.get("publishedAfter")).toBe(
      "2026-01-01T00:00:00Z",
    );
    const year = (await cache()).agencies["sa-1"].years["2026"];
    expect(year.searchedAt).toBe("2026-06-15T12:00:00.000Z");
    expect(year.videos.map((v: { videoId: string }) => v.videoId)).toEqual([
      "vNew",
    ]);
  });

  it("searches a never-searched agency before the agencies searched before, oldest search first", async () => {
    const searches = stubFetch({
      search: () => ({ status: 200, body: { items: [] } }),
    });
    const searchedOn = (searchedAt: string) => ({
      years: { "2026": { searchedAt, videos: [] } },
    });
    const { result } = await run(
      [
        agency("sa-a", "Alpha Police Department", "TX", ""),
        agency("sa-b", "Bravo Police Department", "TX", ""),
        agency("sa-c", "Charlie Police Department", "TX", ""),
      ],
      {
        cache: {
          agencies: {
            "sa-a": searchedOn("2026-05-01T00:00:00.000Z"),
            "sa-b": searchedOn("2026-04-01T00:00:00.000Z"),
          },
        },
      },
    );
    await result;

    expect(searches.map((url) => url.searchParams.get("q"))).toEqual([
      "Charlie Police Department",
      "Bravo Police Department",
      "Alpha Police Department",
    ]);
  });

  it("stops searching on a spent quota, still writes the cached years of the agencies after it, and fails the acquire naming the agency-years not searched", async () => {
    const searches = stubFetch({
      search: () => ({
        status: 403,
        body: { error: { errors: [{ reason: "quotaExceeded" }] } },
      }),
    });
    const cached = (videoId: string, searchedAt: string) => ({
      years: { "2026": { searchedAt, videos: [cachedVideo(videoId)] } },
    });
    const { result, files, file, logs } = await run(
      [
        agency("sa-a", "Alpha Police Department", "TX", ""),
        agency("sa-b", "Bravo Police Department", "TX", ""),
      ],
      {
        cache: {
          agencies: {
            "sa-a": cached("vA", "2026-04-01T00:00:00.000Z"),
            "sa-b": cached("vB", "2026-05-01T00:00:00.000Z"),
          },
        },
      },
    );
    await expect(result).rejects.toThrow(
      "com/youtube/policeactivity: the YouTube quota ran out, so 2 agency-year(s) were not searched. Running the acquire again after the quota resets searches them:\nAlpha Police Department (sa-a) 2026\nBravo Police Department (sa-b) 2026",
    );

    expect(searches).toHaveLength(1);
    expect((await files()).sort()).toEqual([
      "sa-a.videos.json",
      "sa-b.videos.json",
    ]);
    expect(
      (await file("sa-b.videos.json")).videos.map(
        (v: { videoId: string }) => v.videoId,
      ),
    ).toEqual(["vB"]);
    expect(logs.at(-1)).toContain("stopped on quota");
    expect(logs.at(-1)).toContain("1 not searched after the quota stop");
  });

  it("stops the acquire at once, searching nothing, when the channel lookup answer has a changed shape: every search needs the channel (owner's zod rule, 2026-12-22)", async () => {
    const searches: URL[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/channels"))
        return Response.json({ items: [{ id: 7 }] });
      searches.push(url);
      return Response.json({ items: [searchItem("vB")] });
    });
    const { result, files } = await run([
      agency("sa-a", "Alpha Police Department", "TX", ""),
    ]);
    await expect(result).rejects.toThrow(
      /YouTube channel lookup for "@PoliceActivity" does not have the expected shape \(items\.0\.id: /,
    );
    expect(searches).toEqual([]);
    expect(await files()).toEqual([]);
  });

  it("fails only the search whose answer is not a JSON object; the next agency is searched and the acquire fails at its end (owner, 2026-12-22)", async () => {
    const searches: URL[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/channels"))
        return Response.json({ items: [{ id: "UCpa" }] });
      searches.push(url);
      if (url.searchParams.get("q") === "Alpha Police Department")
        return new Response(JSON.stringify("not an object"));
      return Response.json({ items: [searchItem("vB")] });
    });
    const { result, files } = await run([
      agency("sa-a", "Alpha Police Department", "TX", ""),
      agency("sa-b", "Bravo Police Department", "TX", ""),
    ]);
    const error = await result.then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    const failed = new URL(searches[0]!);
    failed.searchParams.delete("key");
    expect(error?.message).toBe(
      [
        "com/youtube/policeactivity: 1 agency search(es) failed, so those agency-years were not searched. Running the acquire again searches them:",
        `Alpha Police Department (sa-a) 2026: com/youtube/policeactivity: 200 for ${failed} is not a JSON object.`,
      ].join("\n"),
    );
    expect(await files()).toEqual(["sa-b.videos.json"]);
  });

  it.each([
    ["has no items list", { kind: "other" }],
    [
      "has a hit whose title is a number",
      { items: [{ id: { videoId: "vA" }, snippet: { title: 7 } }] },
    ],
  ])(
    "fails only the search whose answer %s, naming the field; the next agency is searched and the acquire fails at its end (owner, 2026-12-22)",
    async (_kind, answer) => {
      vi.stubGlobal("fetch", async (input: string) => {
        const url = new URL(input);
        if (url.pathname.endsWith("/channels"))
          return Response.json({ items: [{ id: "UCpa" }] });
        if (url.searchParams.get("q") === "Alpha Police Department")
          return Response.json(answer);
        return Response.json({ items: [searchItem("vB")] });
      });
      const { result, files } = await run([
        agency("sa-a", "Alpha Police Department", "TX", ""),
        agency("sa-b", "Bravo Police Department", "TX", ""),
      ]);
      const error = await result.then(
        () => undefined,
        (thrown: Error) => thrown,
      );
      expect(error?.message).toMatch(
        /^com\/youtube\/policeactivity: 1 agency search\(es\) failed, so those agency-years were not searched\. Running the acquire again searches them:\nAlpha Police Department \(sa-a\) 2026: YouTube search for "Alpha Police Department" in channel UCpa does not have the expected shape \(items/,
      );
      expect(await files()).toEqual(["sa-b.videos.json"]);
    },
  );

  it("fails only the search whose answer has a hit with no video ID; the next agency is searched and the acquire fails at its end (owner, 2026-12-22)", async () => {
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/channels"))
        return Response.json({ items: [{ id: "UCpa" }] });
      if (url.searchParams.get("q") === "Alpha Police Department")
        return Response.json({ items: [{ id: {}, snippet: { title: "x" } }] });
      return Response.json({ items: [searchItem("vB")] });
    });
    const { result, files } = await run([
      agency("sa-a", "Alpha Police Department", "TX", ""),
      agency("sa-b", "Bravo Police Department", "TX", ""),
    ]);
    const error = await result.then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    expect(error?.message).toBe(
      [
        "com/youtube/policeactivity: 1 agency search(es) failed, so those agency-years were not searched. Running the acquire again searches them:",
        'Alpha Police Department (sa-a) 2026: YouTube search for "Alpha Police Department" in channel UCpa returned a hit with no video ID.',
      ].join("\n"),
    );
    expect(await files()).toEqual(["sa-b.videos.json"]);
  });

  it("goes on after a failed search call, then names both the failed and the quota-stopped agency-years", async () => {
    const searches = stubFetch({
      search: (_url, call) =>
        call === 1
          ? { status: 404, body: { error: {} } }
          : call === 2
            ? { status: 200, body: { items: [searchItem("vB")] } }
            : {
                status: 403,
                body: { error: { errors: [{ reason: "quotaExceeded" }] } },
              },
    });
    const { result, files } = await run([
      agency("sa-a", "Alpha Police Department", "TX", ""),
      agency("sa-b", "Bravo Police Department", "TX", ""),
      agency("sa-c", "Charlie Police Department", "TX", ""),
      agency("sa-d", "Delta Police Department", "TX", ""),
    ]);
    const error = await result.then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    expect(searches).toHaveLength(3);
    const failed = new URL(searches[0]!);
    failed.searchParams.delete("key");
    expect(error?.message).toBe(
      [
        "com/youtube/policeactivity: 1 agency search(es) failed, so those agency-years were not searched. Running the acquire again searches them:",
        `Alpha Police Department (sa-a) 2026: com/youtube/policeactivity: 404 for ${failed}: {"error":{}}`,
        "com/youtube/policeactivity: the YouTube quota ran out, so 2 agency-year(s) were not searched. Running the acquire again after the quota resets searches them:",
        "Charlie Police Department (sa-c) 2026",
        "Delta Police Department (sa-d) 2026",
      ].join("\n"),
    );
    expect(await files()).toEqual(["sa-b.videos.json"]);
  });

  it("stops a search at the 500-video limit, keeps the videos it read and succeeds (owner, 2026-12-22)", async () => {
    stubFetch({
      search: (url, call) =>
        url.searchParams.get("q") === "Alpha Police Department"
          ? {
              status: 200,
              body: {
                items: Array.from({ length: 50 }, (_, index) =>
                  searchItem(`v${call}-${index}`),
                ),
                nextPageToken: `page-${call + 1}`,
              },
            }
          : { status: 200, body: { items: [searchItem("vB")] } },
    });
    const { result, files, file, logs } = await run([
      agency("sa-a", "Alpha Police Department", "TX", ""),
      agency("sa-b", "Bravo Police Department", "TX", ""),
    ]);
    await result;
    expect(await files()).toEqual(["sa-a.videos.json", "sa-b.videos.json"]);
    expect((await file("sa-a.videos.json")).videos).toHaveLength(500);
    expect(logs.filter((line) => line.includes("500-video limit"))).toEqual([
      "com/youtube/policeactivity: Alpha Police Department (sa-a) 2026 — reached the YouTube API's 500-video limit; kept the 500 video(s) read.",
    ]);
  });

  it("stops at once when the call log cannot be written, and asks nothing for the next agency", async () => {
    const searches = stubFetch({
      search: () => ({ status: 200, body: { items: [] } }),
    });
    // The channel lookup's write succeeds; the first search's write fails.
    callLog.writesBeforeFailure = 1;
    const { result } = await run([
      agency("sa-a", "Alpha Police Department", "TX", ""),
      agency("sa-b", "Bravo Police Department", "TX", ""),
    ]);
    await expect(result).rejects.toThrow(/^the call log cannot be written$/);
    expect(searches.map((url) => url.searchParams.get("q"))).toEqual([
      "Alpha Police Department",
    ]);
  });

  it("counts a search answer whose body cannot be read as a failed call, and goes on to the next agency", async () => {
    const searches: URL[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/channels"))
        return Response.json({ items: [{ id: "UCpa" }] });
      searches.push(url);
      if (url.searchParams.get("q") === "Alpha Police Department")
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error("connection dropped"));
            },
          }),
        );
      return Response.json({ items: [searchItem("vB")] });
    });
    const { result, files } = await run([
      agency("sa-a", "Alpha Police Department", "TX", ""),
      agency("sa-b", "Bravo Police Department", "TX", ""),
    ]);
    const error = await result.then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    const failed = new URL(searches[0]!);
    failed.searchParams.delete("key");
    expect(error?.message).toBe(
      [
        "com/youtube/policeactivity: 1 agency search(es) failed, so those agency-years were not searched. Running the acquire again searches them:",
        `Alpha Police Department (sa-a) 2026: com/youtube/policeactivity: no answer for ${failed}: connection dropped`,
      ].join("\n"),
    );
    expect(await files()).toEqual(["sa-b.videos.json"]);
  });
});
