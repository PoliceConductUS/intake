import { expect, it } from "vitest";
import {
  assignmentKey,
  parseNews,
  parseProfile,
  releaseRoster,
} from "../../../../../sources/com/serpapi/landing-page-search/release-pages.js";
import { publishPage } from "../../../../../sources/com/serpapi/landing-page-search/publication.js";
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
// The start date and title a test row shows unless it names its own.
const start = "Jan 1, 2020",
  role = "Officer";
const key = (agency: string, startDate = start, title = role) =>
  assignmentKey(profilePath, agency, startDate, title);
function profile(
  agencyPersonnel: [
    id: string,
    heading: string,
    startDate?: string,
    title?: string,
  ][],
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
      ([id, heading, startDate = start, title = role]) =>
        `<tr data-agency-assignment-id="${id}"><th scope="row">${heading}</th><td>${title}</td><td></td><td>${startDate}<span class="record-label">Label</span></td><td></td></tr>`,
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
    key(agencyPath),
    key("name:Agency Without Page"),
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
          agencyPersonnelId: key(agencyPath),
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
  ).toEqual([key(otherAgencyPath), key("name:Agency Without Page")]);
  expect(roster.news[otherAgencyPath]).toHaveLength(1);
});

it("keys two agency_personnel rows at one agency apart by start date, then by title", async () => {
  const { storage } = store({
    "/": news(null),
    [profilePath]: profile(
      [
        ["agency-personnel-1", agencyLink, "Jan 1, 2020", "Jailer"],
        ["agency-personnel-2", agencyLink, "Mar 2, 2022", "Jailer"],
        ["agency-personnel-3", agencyLink, "Mar 2, 2022", "Peace Officer"],
      ],
      news(null),
    ),
  });
  const roster = await releaseRoster(storage, release);
  expect(roster.assignments.map((row) => row.id)).toEqual([
    key(agencyPath, "Jan 1, 2020", "Jailer"),
    key(agencyPath, "Mar 2, 2022", "Jailer"),
    key(agencyPath, "Mar 2, 2022", "Peace Officer"),
  ]);
});

it("stops when a profile lists two agency_personnel rows with one agency, start date and title", async () => {
  const { storage, calls } = store({
    "/": news(null),
    [profilePath]: profile(
      [
        ["agency-personnel-1", agencyLink, "Mar 2, 2022", "Jailer"],
        ["agency-personnel-2", agencyLink, "Mar 2, 2022", "Jailer"],
      ],
      news(null),
    ),
  });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    new Error(
      `${profilePath} lists two agency_personnel rows with one agency, start date and title: Example Police & Fire, Mar 2, 2022, Jailer`,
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

it("reads back the news it published for an officer with two rows at one agency told apart by title, and one at an agency with no page whose name holds & and a quote", async () => {
  const unit = 'Unit & "Night" Watch';
  const fullTemplate =
    '<template data-template="coverage-item"><li><a data-news-title></a><p data-news-publisher></p><p data-news-date><time></time></p><p data-news-summary></p><p data-news-notes></p><p data-news-officers></p></li></template>';
  const pages: Record<string, string> = {
    "/": news(null),
    [profilePath]: profile(
      [
        ["agency-personnel-1", agencyLink],
        ["agency-personnel-2", "Unit &amp; &quot;Night&quot; Watch"],
        ["agency-personnel-3", agencyLink, start, 'Jailer & "Night" Clerk'],
      ],
      news(null).replace(/<template.*<\/template>/, fullTemplate),
    ),
  };
  const built = store(pages).storage;
  const roster = await releaseRoster(built, release);
  const atAgency = key(agencyPath),
    atUnit = key("name:" + unit),
    asJailer = key(agencyPath, start, 'Jailer & "Night" Clerk');
  expect(roster.assignments.map((row) => row.id).sort()).toEqual(
    [atAgency, atUnit, asJailer].sort(),
  );
  const relationship = (sourceId: string, agencyPersonnelId: string) => ({
    namespace: "com/example",
    sourceId,
    agencyPersonnelId,
    occurrenceUrl: story,
    notes: null,
  });
  built.writePage = async (_id, path, html) => {
    pages[path] = html;
    return true;
  };
  built.makeVisible = async () => {};
  await publishPage(built, release, profilePath, roster, {
    articles: [
      {
        namespace: "com/example",
        sourceId: "story-1",
        preferredUrl: story,
        normalizedUrl: story,
        occurrences: {
          [story]: {
            namespace: "com/example",
            sourceId: "story-1",
            url: story,
            title: "Story",
            publishedAt: "2026-11-10",
            sourceName: "Publisher",
            summary: null,
          },
        },
        relationships: [
          relationship("link-agency", atAgency),
          relationship("link-unit", atUnit),
          relationship("link-jailer", asJailer),
        ],
      },
    ],
  });
  expect(pages[profilePath]).toContain("data-agency-key=");
  const reread = await releaseRoster(store(pages).storage, release);
  expect(
    reread.news[profilePath]![0]!.relationships.map((r) => [
      r.sourceId,
      r.agencyPersonnelId,
    ]),
  ).toEqual([
    ["link-jailer", asJailer],
    ["link-agency", atAgency],
    ["link-unit", atUnit],
  ]);
});

// The news this source publishes names each officer by page link, source
// record and agency key, with no agency_personnel row ID (publication.ts
// renderNews).
const published = (agencyKey: string) =>
  `<a data-source-namespace="com/example" data-source-id="link-1" href="${profilePath}" data-agency-key="${agencyKey}" data-start-date="${start}" data-title="${role}">Example Person</a>`;
const twoAgencies: [string, string][] = [
  ["agency-personnel-1", agencyLink],
  ["agency-personnel-2", otherAgencyLink],
  ["agency-personnel-3", "Agency Without Page"],
];

it("reads again a page this source published, joining an officer with rows at several agencies by page path and agency key", async () => {
  const { storage } = store({
    "/": news(null),
    [profilePath]: profile(twoAgencies, news(published(otherAgencyPath))),
  });
  const roster = await releaseRoster(storage, release);
  expect(roster.news[profilePath]![0]!.relationships).toEqual([
    {
      namespace: "com/example",
      sourceId: "link-1",
      agencyPersonnelId: key(otherAgencyPath),
      occurrenceUrl: story,
      notes: null,
    },
  ]);
  expect(roster.news[otherAgencyPath]).toHaveLength(1);
  expect(roster.news[agencyPath]).toBeUndefined();
});

it("reads again a page this source published, joining an officer by the key of an agency with no page", async () => {
  const { storage } = store({
    "/": news(null),
    [profilePath]: profile(
      twoAgencies,
      news(published("name:Agency Without Page")),
    ),
  });
  const roster = await releaseRoster(storage, release);
  expect(
    roster.news[profilePath]![0]!.relationships.map((r) => r.agencyPersonnelId),
  ).toEqual([key("name:Agency Without Page")]);
  expect(roster.news[agencyPath]).toBeUndefined();
  expect(roster.news[otherAgencyPath]).toBeUndefined();
});

it("stops on a page this source published when the agency key names an agency where the officer has no row", async () => {
  const { storage, calls } = store({
    "/": news(null),
    [profilePath]: profile(
      [["agency-personnel-1", agencyLink]],
      news(published(otherAgencyPath)),
    ),
  });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    new Error(
      `News on ${profilePath} names ${profilePath} at ${otherAgencyPath} (start date ${start}, title ${role}), and the release has no agency_personnel row for that officer there.`,
    ),
  );
  expect(calls.some((call) => call.startsWith("write"))).toBe(false);
});

it("stops on a page this source published when an officer's agency key is empty", async () => {
  const { storage } = store({
    "/": news(null),
    [profilePath]: profile(
      [["agency-personnel-1", agencyLink]],
      news(published("")),
    ),
  });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    new Error(
      `News on ${profilePath} names ${profilePath} with no agency_personnel row ID and no agency key, start date and title: ${story}`,
    ),
  );
});

it("stops on a page this source published when an officer has no agency key", async () => {
  const { storage, calls } = store({
    "/": news(null),
    [profilePath]: profile(
      [["agency-personnel-1", agencyLink]],
      news(published(agencyPath).replace(/ data-agency-key="[^"]*"/, "")),
    ),
  });
  await expect(releaseRoster(storage, release)).rejects.toThrow(
    new Error(
      `News on ${profilePath} names ${profilePath} with no agency_personnel row ID and no agency key, start date and title: ${story}`,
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
          startDate: start,
          title: role,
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
      `com/serpapi/landing-page-search: builds/${release}/data/roster.json does not have the expected shape (assignments.0.id: not an agency_personnel key (officer page path, agency key, start date and title); news./personnel/example-person-1/.0.relationships.0.agencyPersonnelId: not an agency_personnel key (officer page path, agency key, start date and title)). Delete it to read the release's pages again.`,
    ),
  );
});
