import { expect, it } from "vitest";
import {
  parseProfile,
  releaseRoster,
} from "../../../../../sources/com/serpapi/landing-page-search/release-pages.js";
import type { NewsStorage } from "../../../../../sources/com/serpapi/landing-page-search/storage.js";

const release = "prod-test";
const profilePath = "/personnel/example-person-1/";
const agencyPath = "/tx/example-county/example/example-police-1/";
const story = "https://www.publisher.example/story?utm_source=feed";

function news(officers: string | null) {
  return `<section data-page-part="news"><h2>News coverage</h2><ul data-news-list>${
    officers === null
      ? ""
      : `<li><a data-news-title href="${story.replace("&", "&amp;")}">Story &amp; more</a><p data-news-publisher>Publisher</p><p data-news-date><time datetime="2026-11-10T00:00:00.000Z">Nov 10, 2026</time></p><p data-news-notes>Public note</p><p data-news-officers>${officers}</p></li>`
  }</ul><template data-template="coverage-item"><li><a data-news-title></a></li></template></section>`;
}
const officerLink = `<a href="${profilePath}">Example Person</a>`;
function profile(jobs: [id: string, heading: string][], section: string) {
  const payload = JSON.stringify({
    firstName: "Example",
    lastName: "Person",
    suffix: "Jr.",
    currentAgency: "A > B",
  }).replaceAll('"', "&quot;");
  const data = {
    "@graph": [
      {
        "@type": "WebPage",
        identifier: {
          propertyID: "https://policeconduct.org/Personnel/",
          value: "p1",
        },
      },
      { "@type": "Person", name: "Example Allan Person Jr." },
    ],
  };
  return `<!doctype html><script type="application/ld+json">${JSON.stringify(data)}</script><button data-prefill-to="/personnel/new/" data-prefill-payload="${payload}">Add</button><table>${jobs
    .map(
      ([id, heading]) =>
        `<tr data-agency-assignment-id="${id}"><th scope="row">${heading}</th></tr>`,
    )
    .join("")}</table>${section}`;
}
const agencyLink = `<a href="${agencyPath}">Example Police &amp; Fire</a>`;

function store(pages: Record<string, string>) {
  const calls: string[] = [];
  const records = new Map<string, unknown>();
  const storage: NewsStorage = {
    async readJson<T>(key: string) {
      calls.push("read " + key);
      return records.has(key)
        ? { value: structuredClone(records.get(key)) as T, etag: "1" }
        : null;
    },
    async writeJson(key, value) {
      calls.push("write " + key);
      records.set(key, structuredClone(value));
      return true;
    },
    async eachPage(id, prefix, visit) {
      calls.push(`pages ${id}${prefix}`);
      for (const [path, html] of Object.entries(pages))
        if (path.startsWith(prefix)) visit(path, html);
    },
    async readPage(id, path) {
      calls.push(`page ${id}${path}`);
      return { value: pages[path]!, etag: "1" };
    },
    async writePage() {
      throw new Error("unexpected");
    },
    async makeVisible() {
      throw new Error("unexpected");
    },
  };
  return { storage, calls };
}

it("reads officers, jobs and news from the pages once per release", async () => {
  const { storage, calls } = store({
    "/": news(null).replace(
      "<ul data-news-list></ul>",
      `<ul data-news-list><li><a data-news-title href="${story}">Story &amp; more</a></li></ul>`,
    ),
    "/personnel/": "<h1>Personnel</h1>",
    [profilePath]: profile(
      [
        ["job-1", agencyLink],
        ["job-2", "Agency Without Page"],
      ],
      news(officerLink),
    ),
    [agencyPath]: news(officerLink),
  });
  const roster = await releaseRoster(storage, release);
  expect(roster.personnel).toEqual([
    {
      id: "p1",
      name: "Example Allan Person Jr.",
      path: profilePath,
      firstName: "Example",
      middleName: "Allan",
      lastName: "Person",
      suffix: "Jr.",
      displayName: "Example Person",
    },
  ]);
  expect(roster.agencies).toEqual([
    {
      id: agencyPath,
      name: "Example Police & Fire",
      path: agencyPath,
      state: "TX",
    },
    {
      id: "name:Agency Without Page",
      name: "Agency Without Page",
      path: null,
      state: null,
    },
  ]);
  expect(roster.assignments.map((a) => a.id)).toEqual(["job-1", "job-2"]);
  expect(Object.keys(roster.news).sort()).toEqual([
    "/",
    profilePath,
    agencyPath,
  ]);
  expect(roster.news[profilePath]).toMatchObject([
    {
      canonicalId: "https://publisher.example/story",
      notes: "Public note",
      occurrences: {
        [story]: {
          title: "Story & more",
          sourceName: "Publisher",
          publishedAt: "2026-11-10T00:00:00.000Z",
        },
      },
      relationships: [{ agencyPersonnelId: "job-1", occurrenceUrl: story }],
    },
  ]);
  expect(roster.news["/"]).toEqual(roster.news[profilePath]);
  expect(calls.filter((call) => call.startsWith("write"))).toEqual([
    "write builds/prod-test/data/roster.json",
  ]);

  calls.length = 0;
  expect(await releaseRoster(storage, release)).toEqual(roster);
  expect(calls).toEqual(["read builds/prod-test/data/roster.json"]);
});

it("uses the only agency without a page when no agency page shows the article", async () => {
  const { storage } = store({
    "/": news(null),
    [profilePath]: profile(
      [
        ["job-1", agencyLink],
        ["job-2", "Agency Without Page"],
      ],
      news(officerLink),
    ),
    [agencyPath]: news(null),
  });
  const roster = await releaseRoster(storage, release);
  expect(roster.news[profilePath]![0]!.relationships).toMatchObject([
    { agencyPersonnelId: "job-2" },
  ]);
  expect(roster.news[agencyPath]).toBeUndefined();
});

it.each([
  [
    "two jobs at the same agency",
    [
      ["job-1", agencyLink],
      ["job-2", agencyLink],
    ],
  ],
  ["no job", []],
] satisfies [string, [string, string][]][])(
  "stops when the pages cannot name the job: %s",
  async (_label, jobs) => {
    const { storage, calls } = store({
      "/": news(null),
      [profilePath]: profile(jobs, news(officerLink)),
      [agencyPath]: news(officerLink),
    });
    await expect(releaseRoster(storage, release)).rejects.toThrow(
      `The pages do not say which job of ${profilePath} the article ${story} concerns`,
    );
    expect(calls.some((call) => call.startsWith("write"))).toBe(false);
  },
);

it("stops when a release has no officer pages or a profile has no name", async () => {
  const { storage } = store({ "/": news(null) });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    "No officer pages in release prod-test",
  );
  expect(() =>
    parseProfile(
      profile([], news(null)).replace("data-prefill-payload", "data-other"),
      profilePath,
    ),
  ).toThrow("Missing officer name on " + profilePath);
});
