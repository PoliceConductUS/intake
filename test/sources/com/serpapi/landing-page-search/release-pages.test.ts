import { expect, it } from "vitest";
import {
  assignmentKey,
  parseNews,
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
      : `<li><a data-news-title href="${story.replaceAll("&", "&amp;")}">Story &amp; more</a><p data-news-publisher>Publisher</p><p data-news-date><time datetime="2026-11-10T00:00:00.000Z">Nov 10, 2026</time></p><p data-news-notes>Public note</p><p data-news-officers>${officers}</p></li>`
  }</ul><template data-template="coverage-item"><li><a data-news-title></a></li></template></section>`;
}
const officerLink = (agencyPersonnelRow: string) =>
  `<a data-agency-assignment-id="${agencyPersonnelRow}" data-source-namespace="com/example" data-source-id="link-${agencyPersonnelRow}" href="${profilePath}">Example Person</a>`;
function profile(
  agencyPersonnel: [id: string, heading: string][],
  section: string,
) {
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
  return `<!doctype html><script type="application/ld+json">${JSON.stringify(data)}</script><button data-prefill-to="/personnel/new/" data-prefill-payload="${payload}">Add</button><table>${agencyPersonnel
    .map(
      ([id, heading]) =>
        `<tr data-agency-assignment-id="${id}"><th scope="row">${heading}</th></tr>`,
    )
    .join("")}</table>${section}`;
}
const agencyLink = `<a href="${agencyPath}">Example Police &amp; Fire</a>`;
const otherAgencyPath = "/tx/example-county/example/example-sheriff-1/";
const otherAgencyLink = `<a href="${otherAgencyPath}">Example Sheriff</a>`;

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

it("reads officers, agency_personnel rows and news from the pages once per release", async () => {
  const { storage, calls } = store({
    "/": news(null).replace(
      "<ul data-news-list></ul>",
      `<ul data-news-list><li><a data-news-title href="${story}">Story &amp; more</a></li></ul>`,
    ),
    "/personnel/": "<h1>Personnel</h1>",
    [profilePath]: profile(
      [
        ["agency-personnel-1", agencyLink],
        ["agency-personnel-2", "Agency Without Page"],
      ],
      news(officerLink("agency-personnel-1")),
    ),
  });
  const roster = await releaseRoster(storage, release);
  expect(roster.personnel).toEqual([
    {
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
  expect(roster.assignments.map((a) => a.id)).toEqual([
    assignmentKey(profilePath, agencyPath),
    assignmentKey(profilePath, "name:Agency Without Page"),
  ]);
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
      relationships: [
        {
          agencyPersonnelId: assignmentKey(profilePath, agencyPath),
          namespace: "com/example",
          sourceId: "link-agency-personnel-1",
          occurrenceUrl: story,
        },
      ],
    },
  ]);
  expect(roster.news["/"]!.map((a) => a.preferredUrl)).toEqual([story]);
  expect(roster.news[agencyPath]).toEqual(roster.news[profilePath]);
  expect(calls.filter((call) => call.startsWith("write"))).toEqual([
    "write builds/prod-test/data/roster.json",
  ]);

  // The saved roster keeps no page database ID (owner, 2026-12-22).
  const saved = JSON.stringify(
    (await storage.readJson(`builds/${release}/data/roster.json`))!.value,
  );
  expect(saved).not.toContain('"agency-personnel-1"');
  expect(saved).not.toContain('"agency-personnel-2"');
  expect(saved).not.toContain('"p1"');

  calls.length = 0;
  expect(await releaseRoster(storage, release)).toEqual(roster);
  expect(calls).toEqual(["read builds/prod-test/data/roster.json"]);
});

it("keeps every agency_personnel row an article names, including one at an agency without a page", async () => {
  const { storage } = store({
    "/": news(null),
    [profilePath]: profile(
      [
        ["agency-personnel-1", agencyLink],
        ["agency-personnel-2", otherAgencyLink],
        ["agency-personnel-3", "Agency Without Page"],
      ],
      news(
        [
          officerLink("agency-personnel-2"),
          officerLink("agency-personnel-3"),
        ].join(", "),
      ),
    ),
  });
  const roster = await releaseRoster(storage, release);
  expect(
    roster.news[profilePath]![0]!.relationships.map((r) => r.agencyPersonnelId),
  ).toEqual([
    assignmentKey(profilePath, otherAgencyPath),
    assignmentKey(profilePath, "name:Agency Without Page"),
  ]);
  expect(roster.news[otherAgencyPath]).toHaveLength(1);
});

it("stops when a profile lists two agency_personnel rows at one agency, which one key cannot tell apart", async () => {
  const { storage, calls } = store({
    "/": news(null),
    [profilePath]: profile(
      [
        ["agency-personnel-1", agencyLink],
        ["agency-personnel-2", agencyLink],
      ],
      news(null),
    ),
  });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    new Error(
      `${profilePath} lists two agency_personnel rows at one agency: Example Police & Fire`,
    ),
  );
  expect(calls.some((call) => call.startsWith("write"))).toBe(false);
});

it("keeps the source record of an article and of each copy shown", () => {
  const [item] = parseNews(
    news(officerLink("agency-personnel-1")).replace(
      "<li>",
      '<li data-source-namespace="com/example" data-source-id="article-1">',
    ),
  );
  const source = { namespace: "com/example", sourceId: "article-1" };
  expect(item!.article).toMatchObject(source);
  expect(item!.article.canonicalId).toBeUndefined();
  expect(item!.occurrence).toMatchObject(source);
});

it("shares one article between pages whose links differ only by tracking parameters", async () => {
  const { storage } = store({
    "/": news("").replace("?utm_source=feed", "?utm_source=home"),
    [profilePath]: profile(
      [["agency-personnel-1", agencyLink]],
      news(officerLink("agency-personnel-1")),
    ),
  });
  const roster = await releaseRoster(storage, release);
  expect(Object.keys(roster.news["/"]![0]!.occurrences)).toEqual([
    story,
    story.replace("feed", "home"),
  ]);
});

it("stops when a news officer has neither an agency_personnel row ID nor a page link, or names an agency_personnel row that no page of the release lists", async () => {
  expect(() => parseNews(news(`<span>Example Person</span>`))).toThrow(
    "News officer without an agency_personnel row ID or a page link: " + story,
  );
  const { storage, calls } = store({
    "/": news(null),
    [profilePath]: profile(
      [["agency-personnel-1", agencyLink]],
      news(officerLink("agency-personnel-9")),
    ),
  });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    `News on ${profilePath} names an agency_personnel row that no page of the release lists: agency-personnel-9`,
  );
  expect(calls.some((call) => call.startsWith("write"))).toBe(false);
});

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

it("stops on a saved roster of a changed shape, naming the record and the field", async () => {
  const { storage } = store({});
  await storage.writeJson(
    `builds/${release}/data/roster.json`,
    {
      personnel: [{ name: "A", path: 7 }],
      agencies: [],
      assignments: [],
      news: {},
    },
    null,
  );
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    `com/serpapi/landing-page-search: builds/${release}/data/roster.json does not have the expected shape (personnel.0.path: `,
  );
});

// The news this source publishes names each officer by page link and source
// record only, with no agency_personnel row ID (publication.ts renderNews).
const publishedOfficer = `<a data-source-namespace="com/example" data-source-id="link-1" href="${profilePath}">Example Person</a>`;

it("reads again a page this source published, joining the officer by page path to their one agency_personnel row", async () => {
  const { storage } = store({
    "/": news(null),
    [profilePath]: profile(
      [["agency-personnel-1", agencyLink]],
      news(publishedOfficer),
    ),
  });
  const roster = await releaseRoster(storage, release);
  expect(roster.news[profilePath]![0]!.relationships).toEqual([
    {
      namespace: "com/example",
      sourceId: "link-1",
      agencyPersonnelId: assignmentKey(profilePath, agencyPath),
      occurrenceUrl: story,
      notes: null,
    },
  ]);
});

it("reads again a page this source published, joining an officer with rows at two agencies by page path and agency path", async () => {
  const { storage } = store({
    "/": news(null),
    [profilePath]: profile(
      [
        ["agency-personnel-1", agencyLink],
        ["agency-personnel-2", otherAgencyLink],
      ],
      news(
        publishedOfficer.replace(
          "<a ",
          `<a data-agency-path="${otherAgencyPath}" `,
        ),
      ),
    ),
  });
  const roster = await releaseRoster(storage, release);
  expect(
    roster.news[profilePath]![0]!.relationships.map((r) => r.agencyPersonnelId),
  ).toEqual([assignmentKey(profilePath, otherAgencyPath)]);
  expect(roster.news[otherAgencyPath]).toHaveLength(1);
  expect(roster.news[agencyPath]).toBeUndefined();
});

it("stops on a page this source published when an officer with rows at two agencies has no agency path", async () => {
  const { storage, calls } = store({
    "/": news(null),
    [profilePath]: profile(
      [
        ["agency-personnel-1", agencyLink],
        ["agency-personnel-2", otherAgencyLink],
      ],
      news(publishedOfficer),
    ),
  });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    new Error(
      `News on ${profilePath} names ${profilePath} with no agency path and no agency_personnel row ID, and the release has 2 agency_personnel rows for that officer.`,
    ),
  );
  expect(calls.some((call) => call.startsWith("write"))).toBe(false);
});

it("stops on a page this source published when the linked officer has no agency_personnel row", async () => {
  const { storage, calls } = store({
    "/": news(null),
    [profilePath]: profile(
      [["agency-personnel-1", agencyLink]],
      news(
        publishedOfficer.replace(
          `href="${profilePath}"`,
          'href="/personnel/no-rows/"',
        ),
      ),
    ),
  });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    new Error(
      `News on ${profilePath} names /personnel/no-rows/ with no agency path and no agency_personnel row ID, and the release has 0 agency_personnel rows for that officer.`,
    ),
  );
  expect(calls.some((call) => call.startsWith("write"))).toBe(false);
});

it("stops on a saved roster written with database IDs, saying to delete it", async () => {
  const { storage } = store({});
  await storage.writeJson(
    `builds/${release}/data/roster.json`,
    {
      personnel: [{ name: "A", path: profilePath }],
      agencies: [{ id: agencyPath, name: "B", path: agencyPath, state: "TX" }],
      assignments: [
        {
          id: "cm0ab12cd0000xyz",
          agencyId: agencyPath,
          personnelPath: profilePath,
        },
      ],
      news: {
        [profilePath]: [
          {
            preferredUrl: story,
            normalizedUrl: story,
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
      },
    },
    null,
  );
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    new Error(
      `com/serpapi/landing-page-search: builds/${release}/data/roster.json does not have the expected shape (assignments.0.id: not an agency_personnel key (officer page path and agency path); news./personnel/example-person-1/.0.relationships.0.agencyPersonnelId: not an agency_personnel key (officer page path and agency path)). Delete it to read the release's pages again.`,
    ),
  );
});
