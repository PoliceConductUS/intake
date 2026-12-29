import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { runDaily } from "../../../sources/com/serpapi/landing-page-search/daily.js";
import type { NewsStorage } from "../../../sources/com/serpapi/landing-page-search/storage.js";
import { assignmentKey } from "../../../sources/com/serpapi/landing-page-search/release-pages.js";

const origin = "https://site.example",
  path = "/personnel/test/",
  release = "prod-test",
  prefix = "com/serpapi/landing-page-search/";

function fixture(
  rows: { keys: string[]; clicks: number; impressions: number }[],
) {
  let serial = 0;
  const objects = new Map<string, { value: unknown; etag: string }>();
  const put = (k: string, v: unknown) =>
    objects.set(k, { value: structuredClone(v), etag: String(++serial) });
  put("builds/prod-test/data/roster.json", {
    agencies: [
      { id: "a", name: "Test Agency", state: "TX", path: "/area/test/" },
    ],
    personnel: [{ name: "Officer Example", path }],
    assignments: [
      {
        id: assignmentKey(path, "a", "Jan 1, 2020", "Officer"),
        agencyId: "a",
        personnelPath: path,
        startDate: "Jan 1, 2020",
        title: "Officer",
      },
    ],
    news: { "/": [] },
  });
  const unexpected = async () => {
    throw Error("unexpected");
  };
  const store: NewsStorage = {
    async readJson<T>(k: string) {
      const ref = objects.get(k);
      return ref
        ? { value: structuredClone(ref.value) as T, etag: ref.etag }
        : null;
    },
    async writeJson(k, v, tag) {
      if ((objects.get(k)?.etag ?? null) !== tag) return false;
      put(k, v);
      return true;
    },
    eachPage: unexpected,
    readPage: unexpected,
    writePage: unexpected,
    makeVisible: unexpected,
  };
  const now = new Date("2026-11-14T14:00:00Z");
  const deps: NonNullable<Parameters<typeof runDaily>[1]> = {
    store,
    snapshot: async () => ({
      releaseId: release,
      artifacts: { bucket: "private", prefix: "unused" },
    }),
    consoleApi: {
      latestWindow: async () => ({
        startDate: "2026-11-06",
        endDate: "2026-11-12",
      }),
      rows: async (_w, offset) => (offset ? [] : rows),
      position: async () => null,
    },
    infer: async () => ({
      summary: "Site summary",
      support: [
        {
          assignmentId: assignmentKey(path, "a", "Jan 1, 2020", "Officer"),
          paragraphIndexes: [0],
        },
      ],
    }),
    newsResults: unexpected,
    readArticle: async (url) => ({
      url,
      html: '<article><h1>Story</h1><p>Officer Example with Test Agency reported the event.</p></article><meta property="article:published_time" content="2026-11-10">',
    }),
    publish: async (_s, _k, batch) =>
      Object.fromEntries(
        batch.destinations.map((d) => [d.path, now.toISOString()]),
      ),
    origin,
    bucket: "private",
    apiKey: "test",
  };
  return { objects, put, deps, now };
}

it("fails when a saved match names an article that is not saved", async () => {
  const { put, deps, now } = fixture([]);
  const articleKey = JSON.stringify([
    "com/serpapi/landing-page-search",
    "https://source.example/gone",
  ]);
  put(prefix + "state.json", {
    releaseId: release,
    articles: [],
    matches: [{ term: "officer", path, articleKey }],
    visible: {},
    comparisons: {},
  });

  await expect(runDaily(now, deps)).rejects.toThrow(
    `Missing article ${articleKey} for the match of "officer" on ${path}`,
  );
});

it("fails when a paragraph names a URL whose saved evidence is missing", async () => {
  const first = "https://source.example/first",
    second = "https://other.example/second";
  const { objects, deps, now } = fixture([
    { keys: ["officer", origin + path], clicks: 28, impressions: 100 },
    { keys: ["agency officer", origin + path], clicks: 22, impressions: 70 },
  ]);
  const evidenceKey =
    prefix +
    "urls/" +
    createHash("sha256").update(first).digest("hex") +
    ".json";
  let searches = 0;
  deps.newsResults = async () => {
    const url = searches++ === 0 ? first : second;
    if (url === second) expect(objects.delete(evidenceKey)).toBe(true);
    return {
      response: { organic_results: [{ link: url }] },
      urls: [url],
      nextStart: null,
    };
  };

  await expect(runDaily(now, deps)).rejects.toThrow(
    `Missing saved evidence for ${first}, named by a paragraph of ${second}`,
  );
});

it("stops on a saved state written with agency_personnel database IDs, saying to delete it", async () => {
  const { put, deps, now } = fixture([]);
  const url = "https://source.example/story";
  put(prefix + "state.json", {
    releaseId: release,
    articles: [
      {
        namespace: "com/serpapi/landing-page-search",
        sourceId: url,
        preferredUrl: url,
        normalizedUrl: url,
        occurrences: {},
        relationships: [
          {
            agencyPersonnelId: "cm0ab12cd0000xyz",
            occurrenceUrl: null,
            notes: null,
          },
        ],
      },
    ],
    matches: [],
    visible: {},
    comparisons: {},
  });
  await expect(runDaily(now, deps)).rejects.toThrow(
    new Error(
      `com/serpapi/landing-page-search: ${prefix}state.json does not have the expected shape (articles.0.relationships.0.agencyPersonnelId: not an agency_personnel key (officer page path, agency key, start date and title)). Deleting it drops the articles, the queue, the pending batch, the visible and comparisons records, the matches and the termSearches wait, so first confirm its pending batch is empty or finish that batch with the code that wrote it. Then delete it to start discovery again.`,
    ),
  );
});
