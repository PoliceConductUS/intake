import { expect, it } from "vitest";
import { parse } from "node-html-parser";
import {
  publishDestinations,
  publishPage,
  type PublicationBatch,
  type Roster,
} from "../../../../../sources/com/serpapi/landing-page-search/publication.js";
import type { ReleaseArticle } from "../../../../../sources/lib/news.js";
import { assignmentKey } from "../../../../../sources/com/serpapi/landing-page-search/release-pages.js";
import type { NewsStorage } from "../../../../../sources/com/serpapi/landing-page-search/storage.js";

const release = "prod-11111111-1111-4111-8111-111111111111";
const path = "/personnel/one/";
const otherPath = "/personnel/two/";
const r = assignmentKey(path, "a", "Jan 1, 2020", "Officer"),
  r2 = assignmentKey(otherPath, "a", "Jan 1, 2020", "Officer");
const agency = "/area/police/";
const roster: Roster = {
  agencies: [{ id: "a", name: "Department", state: "TX", path: agency }],
  personnel: [{ name: "Officer One", path }],
  assignments: [
    {
      id: r,
      agencyId: "a",
      personnelPath: path,
      startDate: "Jan 1, 2020",
      title: "Officer",
    },
  ],
  news: {},
};
const original =
  '<!doctype html><html><head><title>Original</title></head><body><p id="notice">Old</p><section hidden data-page-part="news"><ul data-news-list></ul><template data-template="coverage-item"><li><a data-news-title></a><p data-news-publisher></p><p data-news-date><time></time></p><p data-news-summary></p><p data-news-notes></p><p data-news-officers></p></li></template></section></body></html>';
function article(id: string): ReleaseArticle {
  const url = "https://example.org/" + id;
  return {
    namespace: "com/serpapi/landing-page-search",
    sourceId: url,
    preferredUrl: url,
    normalizedUrl: url,
    occurrences: {
      [url]: {
        namespace: "com/serpapi/landing-page-search",
        sourceId: url,
        url,
        title: "<b>" + id + "</b>",
        publishedAt: "2026-11-10",
        sourceName: "News",
        summary: "A <script>.",
        body: "private story body",
      },
    },
    relationships: [
      {
        namespace: "com/serpapi/landing-page-search",
        sourceId: "rel-" + id,
        agencyPersonnelId: r,
        confidence: "documented",
        notes: "private note",
        occurrenceUrl: url,
      },
    ],
  };
}
function memory() {
  let version = 0;
  const records = new Map<string, { value: unknown; etag: string }>();
  const pages = new Map<string, { html: string; etag: string }>();
  const visible: string[] = [];
  records.set("builds/" + release + "/data/roster.json", {
    value: roster,
    etag: "roster",
  });
  const storage: NewsStorage = {
    async readJson<T>(key: string) {
      return structuredClone(records.get(key) ?? null) as {
        value: T;
        etag: string;
      } | null;
    },
    async writeJson(key, value, previous) {
      if ((records.get(key)?.etag ?? null) !== previous) return false;
      records.set(key, {
        value: structuredClone(value),
        etag: String(++version),
      });
      return true;
    },
    async eachPage() {
      throw new Error("unexpected");
    },
    async readPage(id, p) {
      expect(id).toBe(release);
      const page = pages.get(p);
      return { value: page?.html ?? original, etag: page?.etag ?? "built" };
    },
    async writePage(_id, p, html, previous) {
      if ((pages.get(p)?.etag ?? "built") !== previous) return false;
      pages.set(p, { html, etag: String(++version) });
      return true;
    },
    async makeVisible(id, p) {
      expect(id).toBe(release);
      visible.push(p);
    },
  };
  return { storage, pages, records, visible };
}
it("regenerates all saved parts from the latest page, including escaped news and assignment identity", async () => {
  const { storage, pages } = memory();
  await publishPage(storage, release, path, roster, {
    articles: [article("one")],
  });
  const patch = {
    notice: {
      target: "#notice",
      template: { html: '<span data-part-text="message"></span>' },
      data: { message: "Updated & retained" },
    },
  };
  await publishPage(storage, release, path, roster, { parts: patch });
  const html = pages.get(path)!.html;
  const doc = parse(html);
  expect(doc.querySelector("title")!.text).toBe("Original");
  expect(doc.querySelector("#notice")!.text).toBe("Updated & retained");
  expect(doc.querySelector("[data-page-part]")!.hasAttribute("hidden")).toBe(
    false,
  );
  const item = doc.querySelector("ul li")!;
  expect(item.getAttribute("data-source-id")).toBe("https://example.org/one");
  expect(item.getAttribute("data-source-namespace")).toBe(
    "com/serpapi/landing-page-search",
  );
  expect(item.querySelector("[data-news-title]")!.text).toBe("<b>one</b>");
  expect(item.querySelector("b,script")).toBeNull();
  expect(
    item
      .querySelector("[data-news-officers] a")!
      .getAttribute("data-source-id"),
  ).toBe("rel-one");
  expect(
    item
      .querySelector("[data-news-officers] a")!
      .getAttribute("data-agency-key"),
  ).toBe("a");
  // No agency_personnel row ID is published (owner, 2026-12-22).
  expect(html).not.toContain("data-agency-assignment-id");
  expect(html).not.toMatch(/private (story body|note)/);
});
it("starts the first update from the news the page shows, then from the saved record", async () => {
  const { storage, pages, records } = memory();
  const shown = { ...roster, news: { [path]: [article("built")] } };
  pages.set(path, {
    html: original.replace(
      "<ul data-news-list></ul>",
      '<ul data-news-list><li><a data-news-title href="https://example.org/built">Built</a></li></ul>',
    ),
    etag: "built",
  });
  const key = "builds/" + release + "/data" + path + "index.json";
  const titles = () =>
    parse(pages.get(path)!.html)
      .querySelectorAll("ul [data-news-title]")
      .map((link) => link.text)
      .sort();
  await publishPage(storage, release, path, shown, {
    articles: [article("first")],
  });
  expect(titles()).toEqual(["<b>built</b>", "<b>first</b>"]);
  expect(records.has(key)).toBe(true);
  await publishPage(storage, release, path, roster, {
    articles: [article("second")],
  });
  expect(titles()).toEqual(["<b>built</b>", "<b>first</b>", "<b>second</b>"]);
  expect([...records.keys()].filter((k) => k.includes("/build/"))).toEqual([]);
});
it("stops rather than drop news about an officer without a page", async () => {
  const { storage, pages, records } = memory();
  const html = original.replace(
    "<ul data-news-list></ul>",
    '<ul data-news-list><li><a data-news-title href="https://example.org/kept">Kept</a><p data-news-officers><span data-agency-assignment-id="q">Officer Q</span></p></li></ul>',
  );
  pages.set(agency, { html, etag: "built" });
  await expect(
    publishPage(storage, release, agency, roster, {
      articles: [article("new")],
    }),
  ).rejects.toThrow(
    `News on ${agency} names only officers without a page: https://example.org/kept`,
  );
  expect(pages.get(agency)!.html).toBe(html);
  expect([...records.keys()]).toEqual([
    "builds/" + release + "/data/roster.json",
  ]);
});
it("renders the same page from the latest version as from the built page", async () => {
  const { storage, pages } = memory();
  for (const articles of [[article("a")], [article("b")], [article("a")]])
    await publishPage(storage, release, path, roster, { articles });
  const latest = pages.get(path)!.html;
  pages.delete(path);
  await publishPage(storage, release, path, roster, {
    articles: [article("a")],
  });
  expect(pages.get(path)!.html).toBe(latest);
  expect(parse(latest).querySelectorAll("ul li")).toHaveLength(2);
});
it("retries from saved data when an older HTML write finishes after a newer writer", async () => {
  const { storage, pages } = memory();
  const write = storage.writePage.bind(storage);
  let enter!: () => void, releaseGate!: () => void;
  const entered = new Promise<void>((r) => (enter = r)),
    gate = new Promise<void>((r) => (releaseGate = r));
  let first = true;
  storage.writePage = async (...args) => {
    if (first) {
      first = false;
      enter();
      await gate;
    }
    return write(...args);
  };
  const slow = publishPage(storage, release, path, roster, {
    articles: [article("a")],
  });
  await entered;
  await publishPage(storage, release, path, roster, {
    articles: [article("b")],
  });
  releaseGate();
  await slow;
  expect(
    parse(pages.get(path)!.html)
      .querySelectorAll("ul li")
      .map((e) => e.getAttribute("data-source-id"))
      .sort(),
  ).toEqual(["https://example.org/a", "https://example.org/b"]);
});
it("on a fresh runner replays every pinned destination after an agency visibility failure", async () => {
  const { storage, pages, visible, records } = memory();
  const real = storage.makeVisible;
  const batch: PublicationBatch = {
    releaseId: release,
    destinations: [path, agency].map((path) => ({
      path,
      update: { articles: [article("a")] },
    })),
  };
  storage.makeVisible = async (id, p) => {
    if (p === agency) throw new Error("cache unavailable");
    await real(id, p);
  };
  await expect(
    publishDestinations(storage, "search/position-0", batch, roster),
  ).rejects.toThrow("cache unavailable");
  expect(visible).toEqual([path]);
  const first = (
    records.get("search/position-0")!.value as {
      visible: Record<string, string>;
    }
  ).visible[path];
  expect(new Date(first).toISOString()).toBe(first);
  const newRunner = { ...storage, makeVisible: real };
  const timestamps = await publishDestinations(
    newRunner,
    "search/position-0",
    { releaseId: "prod-new", destinations: [] },
    { agencies: [], personnel: [], assignments: [], news: {} },
  );
  expect(timestamps[path]).toBe(first);
  expect(visible).toEqual([path, path, agency]);
  expect([...pages.keys()]).toEqual([path, agency]);
  expect(JSON.stringify(records.get("search/position-0")?.value)).toContain(
    "rel-a",
  );
});
it("keeps the evidence-bearing copy on each profile and ranks homepage stories using their preferred source", async () => {
  const { storage, pages } = memory();
  const rosterTwo: Roster = {
    ...roster,
    personnel: [...roster.personnel, { name: "Officer Two", path: otherPath }],
    assignments: [
      ...roster.assignments,
      {
        id: r2,
        agencyId: "a",
        personnelPath: otherPath,
        startDate: "Jan 1, 2020",
        title: "Officer",
      },
    ],
  };
  const source = article("wire");
  const copy = "https://example.org/copy?a=1&copy=2";
  source.occurrences[copy] = {
    ...source.occurrences[source.preferredUrl],
    url: copy,
    sourceId: copy,
    title: "Only source for One",
  };
  source.relationships[0]!.occurrenceUrl = copy;
  source.relationships.push({
    ...source.relationships[0]!,
    sourceId: "rel-2",
    agencyPersonnelId: r2,
    occurrenceUrl: source.preferredUrl,
  });
  const another = article("two");
  await publishPage(storage, release, path, rosterTwo, { articles: [source] });
  await publishPage(storage, release, agency, rosterTwo, {
    articles: [source],
  });
  await publishPage(storage, release, "/", rosterTwo, {
    articles: [source, another],
    ranking: {
      windowEnd: "2026-11-11",
      placements: [
        {
          namespace: "com/serpapi/landing-page-search",
          sourceId: another.preferredUrl,
          position: 1,
          clicks: 20,
        },
        {
          namespace: "com/serpapi/landing-page-search",
          sourceId: copy,
          position: 2,
          clicks: 8,
        },
      ],
    },
  });
  const links = (p: string) =>
    parse(pages.get(p)!.html)
      .querySelectorAll("ul [data-news-title]")
      .map((a) => a.getAttribute("href"));
  expect(links(path)).toEqual([copy]);
  expect(
    parse(pages.get(path)!.html)
      .querySelector("ul li")!
      .getAttribute("data-source-id"),
  ).toBe(copy);
  expect(pages.get(path)!.html).toContain(
    'data-source-id="https://example.org/copy?a=1&amp;copy=2"',
  );
  expect(links(agency)).toEqual([source.preferredUrl]);
  expect(links("/")).toEqual([another.preferredUrl, source.preferredUrl]);
  const better = "https://example.org/original";
  const updated: ReleaseArticle = {
    ...source,
    sourceId: better,
    preferredUrl: better,
    normalizedUrl: better,
    occurrences: {
      ...source.occurrences,
      [better]: {
        ...source.occurrences[source.preferredUrl]!,
        url: better,
        sourceId: better,
        domainRank: 1,
      },
    },
    relationships: source.relationships.map((r) => ({
      ...r,
      occurrenceUrl: better,
    })),
  };
  await publishPage(storage, release, agency, rosterTwo, {
    articles: [updated],
  });
  expect(links(agency)).toEqual([better]);
  expect(
    parse(pages.get(agency)!.html)
      .querySelectorAll("ul [data-news-officers] a")
      .map((a) => a.getAttribute("data-source-id")),
  ).toEqual(["rel-wire", "rel-2"]);
});
it("a resumed batch regenerates updated parts without reverting a later saved edit", async () => {
  const { storage, pages } = memory();
  const part = (message: string) => ({
    notice: {
      target: "#notice",
      template: { html: '<span data-part-text="message"></span>' },
      data: { message },
    },
  });
  const batch = (message: string) => ({
    releaseId: release,
    destinations: [{ path, update: { parts: part(message) } }],
  });
  const visible = storage.makeVisible;
  storage.makeVisible = async () => {
    throw new Error("interrupted after data and HTML write");
  };
  await expect(
    publishDestinations(storage, "first", batch("First"), roster),
  ).rejects.toThrow("interrupted");
  storage.makeVisible = visible;
  await publishDestinations(storage, "second", batch("Second"), roster);
  await publishDestinations(storage, "first", batch("First"), roster);
  expect(parse(pages.get(path)!.html).querySelector("#notice")!.text).toBe(
    "Second",
  );
});
it("selects the cited evidence-bearing copy ahead of a higher-ranked reprint and preserves the newest observation", async () => {
  const { storage, pages } = memory();
  const second2 = { ...roster.assignments[0], id: r2 };
  const persons = { ...roster, assignments: [...roster.assignments, second2] };
  const story = article("story"),
    first = "https://a.example/copy",
    second = "https://b.example/cited";
  const metadata = story.occurrences[story.preferredUrl];
  story.occurrences[first] = {
    ...metadata,
    url: first,
    domainRank: 1,
    publisherAttribution: second,
    support: [{ assignmentId: r, paragraphHashes: ["p"] }],
  };
  story.occurrences[second] = {
    ...metadata,
    url: second,
    domainRank: 100,
    observedAt: "2026-11-14T12:00:00Z",
    support: [{ assignmentId: r2, paragraphHashes: ["p"] }],
    title: "Fresh correction",
  };
  story.relationships[0].occurrenceUrl = first;
  story.relationships.push({
    ...story.relationships[0],
    sourceId: r2,
    agencyPersonnelId: r2,
    occurrenceUrl: second,
  });
  await publishPage(storage, release, agency, persons, { articles: [story] });
  const selected = () =>
    parse(pages.get(agency)!.html).querySelector("ul [data-news-title]")!;
  expect(selected().getAttribute("href")).toBe(second);
  const old = structuredClone(story);
  old.occurrences[second].observedAt = "2026-11-12T12:00:00Z";
  old.occurrences[second].title = "Stale summary";
  await publishPage(storage, release, agency, persons, { articles: [old] });
  expect(selected().text).toBe("Fresh correction");
});
it("saves the copy aliases before publishing and replays the batch from the pinned release after a partial write", async () => {
  const { storage, records, pages } = memory();
  const wire = article("wire"),
    copy = "https://publisher.example/story?part=1&topic=2";
  wire.occurrences[copy] = {
    ...wire.occurrences[wire.preferredUrl],
    namespace: "com/serpapi/landing-page-search",
    sourceId: copy,
    url: copy,
    domainRank: 1,
  };
  wire.relationships[0].occurrenceUrl = copy;
  const batch = {
    releaseId: release,
    destinations: [
      { path, update: { articles: [wire] } },
      { path: agency, update: { articles: [wire] } },
    ],
  };
  const real = storage.makeVisible;
  storage.makeVisible = async (id, p) => {
    expect(records.get(`builds/${release}/data/alias.json`)!.value).toEqual({
      CoverageLink: { [copy]: wire.sourceId },
    });
    if (p === agency) throw Error("interrupted");
    await real(id, p);
  };
  await expect(
    publishDestinations(storage, "batch", batch, roster),
  ).rejects.toThrow("interrupted");
  storage.makeVisible = real;
  await publishDestinations(
    storage,
    "batch",
    { releaseId: "latest", destinations: [] },
    roster,
  );
  for (const p of [path, agency])
    expect(
      parse(pages.get(p)!.html)
        .querySelector("ul li")!
        .getAttribute("data-source-id"),
    ).toBe(copy);
});
it("stops on saved page data written with agency_personnel database IDs, saying to delete it", async () => {
  const { storage, records } = memory();
  const key = "builds/" + release + "/data" + path + "index.json";
  const old = article("old");
  old.relationships[0].agencyPersonnelId = "cm0ab12cd0000xyz";
  old.occurrences[old.preferredUrl].support = [
    { assignmentId: "cm0ab12cd0000xyz", paragraphHashes: [] },
  ] as never;
  records.set(key, {
    etag: "old",
    value: {
      news: {
        target: "[data-page-part='news']",
        template: { fromOriginal: "template[data-template='coverage-item']" },
        data: { articles: [old] },
      },
    },
  });
  await expect(
    publishPage(storage, release, path, roster, { articles: [article("new")] }),
  ).rejects.toThrow(
    new Error(
      `com/serpapi/landing-page-search: ${key} does not have the expected shape (news.data.articles.0.occurrences.https://example.org/old.support.0.assignmentId: not an agency_personnel key (officer page path, agency key, start date and title); news.data.articles.0.relationships.0.agencyPersonnelId: not an agency_personnel key (officer page path, agency key, start date and title)). Delete it together with builds/${release}/data/roster.json, in the order of "Recovery after the 2026-12-22 key change" in sources/com/serpapi/landing-page-search/README.md.`,
    ),
  );
});
it("stops on a saved publication checkpoint written with agency_personnel database IDs, saying to delete it", async () => {
  const { storage, records } = memory();
  const old = article("old");
  old.relationships[0].agencyPersonnelId = "cm0ab12cd0000xyz";
  records.set("batches/old.json", {
    etag: "old",
    value: {
      releaseId: release,
      destinations: [{ path, update: { articles: [old] } }],
      visible: {},
      complete: false,
    },
  });
  await expect(
    publishDestinations(
      storage,
      "batches/old.json",
      { releaseId: release, destinations: [] },
      roster,
    ),
  ).rejects.toThrow(
    new Error(
      'com/serpapi/landing-page-search: batches/old.json does not have the expected shape (destinations.0.update.articles.0.relationships.0.agencyPersonnelId: not an agency_personnel key (officer page path, agency key, start date and title)). Delete it in the order of "Recovery after the 2026-12-22 key change" in sources/com/serpapi/landing-page-search/README.md.',
    ),
  );
});
