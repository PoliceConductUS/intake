import type { PersonnelResult } from "../../../../../src/cli/transform/source-transform.js";
import { personnelResolver } from "../../../personnel-resolver.js";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  readSpreadsheet,
  spreadsheets,
} from "../../../../../sources/org/psvproject/arrest-tracker/spreadsheet.js";
import {
  acquire,
  acquireArticles,
} from "../../../../../sources/org/psvproject/arrest-tracker/acquire.js";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { openAsBlob } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import { transform } from "../../../../../sources/org/psvproject/arrest-tracker/transform.js";
import { readXlsx } from "../../../../../src/cli/transform/read-xlsx.js";
import {
  articleText,
  digest,
} from "../../../../../sources/org/psvproject/arrest-tracker/acquire.js";
import { facts, job, person as officer } from "./article-facts-fixture.js";
import { unusedServiceClients } from "../../../../shared/services/harness.js";
import { transform as mnPostTransform } from "../../../../../sources/com/site/my/mnitservices/post-license-search/transform.js";
import { createCallCache } from "../../../../../src/cli/state/call-cache/index.js";
import { createTransformDataContext } from "../../../../../src/cli/transform/personnel-resolver.js";
import type { DatabaseClient } from "../../../../../src/cli/database/index.js";
import { AgencyPersonnelSpec } from "../../../../../src/shared/io/index.js";
import type { SourceNameToCanonicalIdLedger } from "../../../../../src/cli/state/source-name-to-canonical-id/index.js";
import { brokenAnswerCounts, brokenAnswers } from "../../../broken-answers.js";

it("retains reporting when a page also has an article element for weather alerts", () => {
  expect(
    articleText(
      Buffer.from(
        "<article>Weather alert</article><article>Officer John Smith worked for Example Police Department.</article>",
      ),
    ).text,
  ).toContain("John Smith");
});

it("rejects a non-workbook response before saving it as the annual source", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "officer-workbook-"));
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("<html>Sign in</html>"));
  try {
    await expect(
      acquire({
        clients: unusedServiceClients(),
        sourceDir: dir,
        state: dir,
        env: {},
        data: { agencies: vi.fn(), agencyNamesInState: vi.fn() },
      }),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledOnce();
    await expect(
      readFile(path.join(dir, String(spreadsheets[0].year), "source.xlsx")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    fetch.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

it("preserves every named entry, investigation-only link, and actual hyperlink", async () => {
  const file = await openAsBlob(
    "sources/org/psvproject/arrest-tracker/2026-10-15.xlsx",
  );
  const rows = await readSpreadsheet(await file.arrayBuffer());
  const linked = rows.filter((r) => r.url !== null);
  expect(linked).toHaveLength(354);
  expect(linked.filter((r) => r.name !== "")).toHaveLength(345);
  expect(
    rows.filter((r) => r.url === null).map((r) => [r.row, r.name, r.state]),
  ).toEqual([
    [351, "Year to Date: 345", ""],
    [353, "Investigation Without Outcome:", ""],
  ]);
  expect(rows.find((r) => r.row === 361)).toMatchObject({
    name: "",
    url: "http://news5cleveland.com/news/local-news/akron-canton-news/officer-who-fatally-shot-jazmir-tucker-under-investigation-for-sexual-assault-allegations",
  });
  expect(rows[0]).toMatchObject({
    row: 4,
    name: "Richard Johnson",
    state: "AK",
  });
});

it.each([
  [
    "articles.json",
    [
      {
        url: "https://example.com/article",
        retrievedAt: "2026-01-01T00:00:00Z",
        status: "200",
        finalUrl: null,
        bodyFile: null,
        sha256: null,
        textFile: null,
        title: null,
        error: null,
      },
    ],
    { url: "https://example.com/sheet", rows: [] },
    /articles\.json does not have the expected shape \(0\.status: /,
  ],
  [
    "articles.json",
    [
      {
        url: "https://example.com/article",
        retrievedAt: "2026-01-01T00:00:00Z",
        status: 200,
        finalUrl: null,
        bodyFile: null,
        sha256: null,
        title: null,
        error: null,
      },
    ],
    { url: "https://example.com/sheet", rows: [] },
    /articles\.json does not have the expected shape \(0\.textFile: /,
  ],
  [
    "spreadsheet.json",
    [],
    {
      url: "https://example.com/sheet",
      rows: [
        {
          row: 4,
          name: "A",
          title: "",
          category: "",
          outcome: "",
          linkText: "",
          url: null,
        },
      ],
    },
    /spreadsheet\.json does not have the expected shape \(rows\.0\.state: /,
  ],
  [
    "spreadsheet.json",
    [],
    {
      url: "https://example.com/sheet",
      rows: [
        {
          row: 4,
          name: null,
          state: "TX",
          title: "",
          category: "",
          outcome: "",
          linkText: "",
          url: null,
        },
      ],
    },
    /spreadsheet\.json does not have the expected shape \(rows\.0\.name: /,
  ],
  [
    "spreadsheet.json",
    [],
    {
      url: "https://example.com/sheet",
      rows: [
        {
          row: "4",
          name: "A",
          state: "TX",
          title: "",
          category: "",
          outcome: "",
          linkText: "",
          url: null,
        },
      ],
    },
    /spreadsheet\.json does not have the expected shape \(rows\.0\.row: /,
  ],
])(
  "stops on a changed shape of %s (owner, 2026-12-22)",
  async (_file, articles, sheet, message) => {
    const dir = await mkdtemp(path.join(tmpdir(), "officer-transform-"));
    onTestFinished(() => rm(dir, { recursive: true, force: true }));
    await writeFile(path.join(dir, "articles.json"), JSON.stringify(articles));
    await writeFile(path.join(dir, "spreadsheet.json"), JSON.stringify(sheet));
    await writeFile(path.join(dir, "article-facts.json"), "[]");
    await expect(
      transform({
        paths: [
          path.join(dir, "spreadsheet.json"),
          path.join(dir, "articles.json"),
        ],
        state: dir,
        emit: async () => {},
        readXlsx,
        data: {
          resolveAgency: async () => null,
          resolvePersonnel: personnelResolver(() => "officer-1"),
        },
      }),
    ).rejects.toThrow(message);
  },
);

it("links only article-supported identities and reports unresolved officers", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "officer-transform-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const body = "Officer John Smith worked for Example Police Department.";
  await writeFile(path.join(dir, "article.html"), body);
  await writeFile(path.join(dir, "article.txt"), body);
  await writeFile(
    path.join(dir, "articles.json"),
    JSON.stringify([
      {
        url: "https://example.com/article",
        retrievedAt: "2026-01-01T00:00:00Z",
        finalUrl: null,
        status: 200,
        error: null,
        title: "Report",
        sha256: digest(body),
        bodyFile: "article.html",
        textFile: "article.txt",
      },
    ]),
  );
  await writeFile(
    path.join(dir, "spreadsheet.json"),
    JSON.stringify({
      url: spreadsheets[1].url,
      rows: [
        {
          row: 4,
          title: "Officer",
          category: "SA",
          outcome: "Arrest",
          linkText: "",
          name: "John Smith",
          state: "TX",
          url: "https://example.com/article",
        },
      ],
    }),
  );
  await writeFile(
    path.join(dir, "article-facts.json"),
    JSON.stringify([
      facts("https://example.com/article", digest(body), [
        officer("John Smith", {
          passages: [body],
          employment: [job({ passages: [body] })],
        }),
      ]),
    ]),
  );
  const data = {
    resolveAgency: async () => ({
      agencyId: "agency-1",
    }),
    resolvePersonnel: personnelResolver(() => "officer-1"),
    agencyOfPersonnel: async () => "agency-1",
  };
  const args = {
    paths: [
      path.join(dir, "spreadsheet.json"),
      path.join(dir, "articles.json"),
      path.join(dir, "articles", "nested.html"),
    ],
    state: dir,
    emit: async () => {},
    readXlsx,
    data,
  };
  const result = await transform(args);
  expect(Object.values(result.artifacts[1].records)[0].spec).toMatchObject({
    agency_personnel_id: "officer-1",
  });
  const older = path.join(dir, "2025", "spreadsheet.json");
  await mkdir(path.dirname(older));
  await writeFile(
    older,
    JSON.stringify({
      url: spreadsheets[0].url,
      rows: [
        {
          row: 9,
          name: "",
          title: "",
          category: "",
          outcome: "",
          linkText: "",
          state: "TX",
          url: "https://example.com/article",
        },
      ],
    }),
  );
  expect(
    new Set(spreadsheets.map((sheet) => new URL(sheet.url).pathname)).size,
  ).toBe(2);
  const combined = await transform({ ...args, paths: [...args.paths, older] });
  const records = Object.values(combined.artifacts[0].records);
  expect(records).toHaveLength(1);
  for (const [sheet, row] of [
    [spreadsheets[0], 9],
    [spreadsheets[1], 4],
  ] as const) {
    expect(records[0]).toMatchObject({
      spec: {
        notes: expect.stringContaining(`${sheet.url}; GENERAL rows ${row}`),
      },
    });
  }
  const unresolved = await transform({
    ...args,
    data: {
      ...data,
      resolvePersonnel: personnelResolver(() => [
        { reason: "no-officer", name: "John Smith" },
      ]),
    },
  });
  expect(unresolved.artifacts[1].records).toEqual({});
  const [entry] = JSON.parse(
    await readFile(path.join(dir, "mapping-report.json"), "utf8"),
  ) as Record<string, unknown>[];
  expect(entry).toMatchObject({
    name: "John Smith",
    status: "officer-unresolved",
    reason: "no-officer",
    agencyPersonnelId: null,
  });
  expect(entry).not.toHaveProperty("recordDate");
  expect(entry).not.toHaveProperty("skippedDates");
  expect(entry).not.toHaveProperty("conductDate");
  const asked: unknown[] = [];
  const notFoundLines: string[] = [];
  const otherState = await transform({
    ...args,
    logger: { info: (line) => notFoundLines.push(line) },
    data: {
      ...data,
      resolveAgency: async (input) => {
        asked.push(input);
        return null;
      },
    },
  });
  expect(asked).toEqual([
    { agencyName: "Example Police Department", state: "TX" },
  ]);
  expect(otherState.artifacts[1].records).toEqual({});
  expect(notFoundLines.filter((line) => line.includes("left out"))).toEqual([
    "org/psvproject/arrest-tracker: https://example.com/article left out: no officer linked: agency not found 1.",
  ]);
  await writeFile(
    path.join(dir, "article-facts.json"),
    JSON.stringify([
      facts("https://example.com/article", digest(body), [
        officer("John Smith", {
          passages: [body],
          employment: [job({ state: null, passages: [body] })],
        }),
      ]),
    ]),
  );
  const stateLines: string[] = [];
  expect(
    (
      await transform({
        ...args,
        logger: { info: (line) => stateLines.push(line) },
      })
    ).artifacts[1].records,
  ).toEqual({});
  expect(
    await readFile(path.join(dir, "mapping-report.json"), "utf8"),
  ).toContain("agency-state-unknown");
  expect(stateLines.filter((line) => line.includes("left out"))).toEqual([
    "org/psvproject/arrest-tracker: https://example.com/article left out: no officer linked: state unknown 1.",
  ]);
  const undated = {
    summary: "Accused.",
    status: "charged" as const,
    date: null,
    conductDate: "2023-02-30",
    charges: [],
    outcome: null,
    court: null,
    caseNumber: null,
    passages: [body],
  };
  const withPublished = (
    publishedOn: string,
    employment = [
      job({ duringConduct: "yes", passages: [body] }),
      job({
        agency: "Second Police Department",
        duringConduct: "yes",
        passages: ["Officer John Smith"],
      }),
    ],
  ) =>
    writeFile(
      path.join(dir, "article-facts.json"),
      JSON.stringify([
        {
          ...facts("https://example.com/article", digest(body), [
            officer("John Smith", {
              passages: [body],
              employment,
              accusations: [undated],
            }),
          ]),
          publishedOn,
        },
      ]),
    );
  await withPublished("2024-06-01");
  const logged: string[] = [];
  // A person at two agencies at conduct time is one query with both agencies,
  // one mapping-report entry for each result, and each reason counted once.
  const queries: unknown[] = [];
  const twoJobs = (results: PersonnelResult[]) =>
    transform({
      ...args,
      logger: { info: (line) => logged.push(line) },
      data: {
        resolveAgency: async ({ agencyName }) => ({
          agencyId:
            agencyName === "Second Police Department" ? "agency-2" : "agency-1",
        }),
        resolvePersonnel: async (asked) => {
          queries.push(...asked);
          return asked.map(() => results);
        },
        agencyOfPersonnel: async () => "agency-2",
      },
    });
  const entries = async () =>
    JSON.parse(
      await readFile(path.join(dir, "mapping-report.json"), "utf8"),
    ) as Record<string, unknown>[];
  const linked = await twoJobs([{ agencyPersonnelId: "officer-1" }]);
  expect(queries).toEqual([
    {
      record: "https://example.com/article",
      agencyIds: ["agency-1", "agency-2"],
      text: "John Smith",
      recordDate: { value: "2024-06-01", kind: "event" },
    },
  ]);
  const mapped = (await entries()).filter(
    (entry) => entry.name === "John Smith",
  );
  expect(mapped).toHaveLength(1);
  // A linked entry names the linked row's own agency (owner, 2026-12-22).
  expect(mapped[0]).toMatchObject({
    status: "mapped",
    agencyPersonnelId: "officer-1",
    agency: "Second Police Department",
    state: "TX",
  });
  expect(mapped[0]).not.toHaveProperty("agencies");
  // The second job's passage is kept in the entry and the association notes.
  expect(mapped[0]!.passages).toEqual([body, "Officer John Smith"]);
  const notes = Object.values(
    linked.artifacts.find(
      (artifact) => artifact.kind === "CoverageLinkAgencyPersonnel",
    )?.records ?? {},
  ).map((record) => (record as { spec: { notes: string } }).spec.notes);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain("Officer John Smith\n");
  const none: string[] = [];
  await transform({
    ...args,
    logger: { info: (line) => none.push(line) },
    data: {
      resolveAgency: async ({ agencyName }) => ({
        agencyId:
          agencyName === "Second Police Department" ? "agency-2" : "agency-1",
      }),
      resolvePersonnel: async (asked) =>
        asked.map(() => [
          { reason: "no-officer" as const, name: "John Smith" },
        ]),
    },
  });
  expect(none.filter((line) => line.includes("left out"))).toEqual([
    "org/psvproject/arrest-tracker: https://example.com/article left out: no officer linked: no-officer 1.",
  ]);
  // An entry with no link lists all the person's agencies.
  const unlinked = (await entries()).filter(
    (entry) => entry.name === "John Smith",
  );
  expect(unlinked).toHaveLength(1);
  expect(unlinked[0]).toMatchObject({
    status: "officer-unresolved",
    agencies: [
      { agency: "Example Police Department", state: "TX" },
      { agency: "Second Police Department", state: "TX" },
    ],
  });
  expect(unlinked[0]).not.toHaveProperty("agency");
  // A linked row at an agency that is not one of the person's agencies
  // stops the transform (invariant broken), and so does a context with no
  // agencyOfPersonnel.
  const linkedAt = (agencyOfPersonnel?: () => Promise<string>) =>
    transform({
      ...args,
      logger: { info: () => {} },
      data: {
        resolveAgency: async ({ agencyName }) => ({
          agencyId:
            agencyName === "Second Police Department" ? "agency-2" : "agency-1",
        }),
        resolvePersonnel: async (asked) =>
          asked.map(() => [{ agencyPersonnelId: "officer-1" }]),
        ...(agencyOfPersonnel === undefined ? {} : { agencyOfPersonnel }),
      },
    });
  await expect(linkedAt(async () => "agency-9")).rejects.toThrow(
    "agency_personnel row officer-1 is at agency agency-9, which is not one of John Smith's agencies (invariant broken).",
  );
  await expect(linkedAt()).rejects.toThrow(
    "the transform data context has no agencyOfPersonnel.",
  );
  expect(logged.filter((line) => line.includes("not a date"))).toEqual([
    'org/psvproject/arrest-tracker: https://example.com/article gives a date of the conduct that is not a date: "2023-02-30".',
  ]);
  expect(logged.filter((line) => line.includes("publication date"))).toEqual([
    "org/psvproject/arrest-tracker: https://example.com/article gives no date of the conduct by John Smith that can be read, so the article's publication date 2024-06-01 is used for officer matching.",
  ]);
  // Two jobs at the same agency list it once.
  await withPublished("2024-06-01", [
    job({ duringConduct: "yes", passages: [body] }),
    job({ duringConduct: "yes", passages: ["Officer John Smith"] }),
  ]);
  queries.length = 0;
  await twoJobs([{ agencyPersonnelId: "officer-1" }]);
  expect(queries).toMatchObject([{ agencyIds: ["agency-1"] }]);
  const [same] = (await entries()).filter(
    (entry) => entry.name === "John Smith",
  );
  expect(same).toMatchObject({
    agency: "Example Police Department",
    passages: [body, "Officer John Smith"],
  });
  expect(same).not.toHaveProperty("agencies");
  // A publication date that is not a real day is logged and not used.
  await withPublished("2024-02-30");
  const unread: string[] = [];
  await transform({ ...args, logger: { info: (line) => unread.push(line) } });
  expect(unread.filter((line) => line.includes("publication date"))).toEqual([
    'org/psvproject/arrest-tracker: https://example.com/article gives a publication date that is not a date: "2024-02-30".',
  ]);
  // The date is not used, so not logged, for an officer whose agency's state
  // is unknown.
  await withPublished("2024-06-01", [
    job({ state: null, duringConduct: "yes", passages: [body] }),
  ]);
  const unused: string[] = [];
  await transform({ ...args, logger: { info: (line) => unused.push(line) } });
  expect(unused.filter((line) => line.includes("publication date"))).toEqual(
    [],
  );
  // A name of only spaces gets status name-blank and is not sent to the
  // matcher (owner, 2026-12-22).
  await writeFile(
    path.join(dir, "article-facts.json"),
    JSON.stringify([
      facts("https://example.com/article", digest(body), [
        officer("   ", {
          passages: [body],
          employment: [job({ duringConduct: "yes", passages: [body] })],
        }),
      ]),
    ]),
  );
  const blankAsked: unknown[] = [];
  const blank: string[] = [];
  await transform({
    ...args,
    logger: { info: (line) => blank.push(line) },
    data: {
      ...data,
      resolvePersonnel: async (asked) => {
        blankAsked.push(...asked);
        return [];
      },
    },
  });
  expect(blankAsked).toEqual([]);
  expect(
    (await entries()).filter((entry) => entry.name === "   "),
  ).toMatchObject([{ status: "name-blank", agencyPersonnelId: null }]);
  expect(blank.filter((line) => line.includes("left out"))).toEqual([
    "org/psvproject/arrest-tracker: https://example.com/article left out: no officer linked: no name found.",
  ]);
  // Spec "PSV article": the latest conduct date that can be read is the
  // record date, and a conduct date that is not a date is logged.
  await writeFile(
    path.join(dir, "article-facts.json"),
    JSON.stringify([
      {
        ...facts("https://example.com/article", digest(body), [
          officer("John Smith", {
            passages: [body],
            employment: [job({ duringConduct: "yes", passages: [body] })],
            accusations: ["2021-05", "2021", "2023-13"].map((conductDate) => ({
              ...undated,
              conductDate,
            })),
          }),
        ]),
        publishedOn: "2024-06-01",
      },
    ]),
  );
  const dates: unknown[] = [];
  const dated: string[] = [];
  await transform({
    ...args,
    logger: { info: (line) => dated.push(line) },
    data: {
      ...data,
      resolvePersonnel: async (asked) => {
        dates.push(...asked.map((query) => query.recordDate));
        return asked.map(() => [{ agencyPersonnelId: "officer-1" }]);
      },
    },
  });
  expect(dates).toEqual([{ value: "2021", kind: "event" }]);
  expect(dated.filter((line) => line.includes("not a date"))).toEqual([
    'org/psvproject/arrest-tracker: https://example.com/article gives a date of the conduct that is not a date: "2023-13".',
  ]);
  await writeFile(path.join(dir, "article.html"), "Changed source");
  await expect(transform(args)).rejects.toThrow("digest");
});

it("retains rejected article responses and extracts successful article evidence", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "officer-articles-"));
  const results = await acquireArticles(
    ["https://example.com/ok", "https://example.com/denied"],
    dir,
    async (url) =>
      url.endsWith("ok")
        ? new Response(
            "<html><title>Article</title><article>Officer John Smith works for Example Police Department.</article></html>",
          )
        : new Response("Access denied", { status: 403 }),
  );
  expect(results[0]).toMatchObject({
    status: 200,
    title: "Article",
    error: null,
  });
  expect(
    await readFile(path.join(dir, results[0].textFile!), "utf8"),
  ).toContain("John Smith");
  expect(results[1]).toMatchObject({ status: 403, error: "HTTP 403" });
  expect(await readFile(path.join(dir, results[1].bodyFile!), "utf8")).toBe(
    "Access denied",
  );
});

it("saves a row with an empty link cell and requests no article for it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "officer-acquire-"));
  const workbook = await readFile(
    "sources/org/psvproject/arrest-tracker/2026-10-15.xlsx",
  );
  const requested: string[] = [];
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const url = String(input);
      requested.push(url);
      return url.startsWith("https://docs.google.com/")
        ? new Response(workbook)
        : new Response("Not found", { status: 404 });
    });
  try {
    await acquire({
      clients: unusedServiceClients(),
      sourceDir: dir,
      state: dir,
      env: {},
      data: { agencies: vi.fn(), agencyNamesInState: vi.fn() },
    });
    const sheet = JSON.parse(
      await readFile(path.join(dir, "2026", "spreadsheet.json"), "utf8"),
    );
    expect(
      sheet.rows.find((row: { row: number }) => row.row === 351),
    ).toMatchObject({ name: "Year to Date: 345", url: null });
    // The 2026-10-15 workbook holds 350 distinct article URLs; the same
    // workbook is served for both years here.
    expect(
      requested.filter((url) => !url.startsWith("https://docs.google.com/")),
    ).toHaveLength(350);
    expect(
      JSON.parse(await readFile(path.join(dir, "articles.json"), "utf8")),
    ).toHaveLength(350);
  } finally {
    fetch.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

it("keeps the facts of the previous download for an article that is gone", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "officer-previous-"));
  const previous = path.join(dir, "previous");
  const stopped = path.join(dir, "stopped-early");
  const sourceDir = path.join(dir, "new");
  await mkdir(previous);
  await mkdir(stopped);
  const workbook = await readFile(
    "sources/org/psvproject/arrest-tracker/2026-10-15.xlsx",
  );
  const rows = await readSpreadsheet(
    await new Blob([new Uint8Array(workbook)]).arrayBuffer(),
  );
  const url = rows.find((row) => row.url !== null)!.url!;
  const kept = facts(url, "page-digest", [officer("John Smith")]);
  await writeFile(
    path.join(previous, "article-facts.json"),
    JSON.stringify([kept, { url: "https://example.com/old", officers: [] }]),
  );
  const log: string[] = [];
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      String(input).startsWith("https://docs.google.com/")
        ? new Response(workbook)
        : new Response("Not found", { status: 404 }),
    );
  try {
    await acquire({
      clients: unusedServiceClients(),
      sourceDir,
      previousSourceDirs: [stopped, previous],
      logger: { info: (message) => log.push(message) },
      state: dir,
      env: {},
      data: { agencies: vi.fn(), agencyNamesInState: vi.fn() },
    });
    expect(
      JSON.parse(
        await readFile(path.join(sourceDir, "article-facts.json"), "utf8"),
      ),
    ).toEqual([kept]);
    expect(log.join("\n")).toContain("Reading again the articles of 1 records");
  } finally {
    fetch.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

type FixtureRow = {
  row: number;
  name: string;
  state: string;
  url: string | null;
};

async function trackerFixture(input: {
  rows: FixtureRow[];
  articles: Array<{ url: string; body: string | null }>;
  reviews: Array<{ url: string; officers: string[] }>;
}) {
  const dir = await mkdtemp(path.join(tmpdir(), "officer-outcomes-"));
  const bodies = new Map(input.articles.map((a) => [a.url, a.body]));
  await writeFile(
    path.join(dir, "articles.json"),
    JSON.stringify(
      await Promise.all(
        input.articles.map(async ({ url, body }, index) => {
          if (body === null)
            return {
              url,
              retrievedAt: "2026-01-01T00:00:00Z",
              finalUrl: null,
              status: 404,
              error: "HTTP 404",
              title: null,
              sha256: null,
              bodyFile: null,
              textFile: null,
            };
          await writeFile(path.join(dir, `${index}.html`), body);
          return {
            url,
            retrievedAt: "2026-01-01T00:00:00Z",
            finalUrl: null,
            status: 200,
            error: null,
            title: "Report",
            sha256: digest(body),
            bodyFile: `${index}.html`,
            textFile: `${index}.txt`,
          };
        }),
      ),
    ),
  );
  await writeFile(
    path.join(dir, "spreadsheet.json"),
    JSON.stringify({
      url: spreadsheets[1].url,
      rows: input.rows.map((row) => ({
        title: "Officer",
        category: "SA",
        outcome: "Arrest",
        linkText: row.url ?? "",
        ...row,
      })),
    }),
  );
  await writeFile(
    path.join(dir, "article-facts.json"),
    JSON.stringify(
      input.reviews.map(({ url, officers }) =>
        facts(
          url,
          digest(bodies.get(url) ?? ""),
          officers.map((name) =>
            officer(name, { employment: [job({ passages: [name] })] }),
          ),
        ),
      ),
    ),
  );
  return {
    dir,
    run: (logged: string[] = []) =>
      transform({
        paths: [
          path.join(dir, "spreadsheet.json"),
          path.join(dir, "articles.json"),
        ],
        state: dir,
        logger: { info: (line) => logged.push(line) },
        emit: async () => {},
        readXlsx,
        data: {
          resolveAgency: async () => ({
            agencyId: "agency-1",
          }),
          resolvePersonnel: personnelResolver(({ text }) =>
            text === "John Smith" ? "officer-1" : undefined,
          ),
        },
      }),
  };
}

const mapped = "https://example.com/mapped";

it("gives every workbook row one outcome and reports a row with an empty link cell on its state's licensing authority", async () => {
  const { dir, run } = await trackerFixture({
    rows: [
      { row: 4, name: "John Smith", state: "TX", url: mapped },
      { row: 5, name: "Ann Lee", state: "MN", url: null },
      { row: 6, name: "Bo Diaz", state: "TX", url: "https://example.com/gone" },
      { row: 7, name: "Cy Ford", state: "OR", url: "https://example.com/new" },
      { row: 8, name: "Di Hall", state: "TX", url: "https://example.com/none" },
      {
        row: 9,
        name: "Mary Jones",
        state: "TX",
        url: "https://example.com/unknown",
      },
      { row: 10, name: "", state: "", url: mapped },
      // A second row citing the unlinked article: counted by rows.
      {
        row: 11,
        name: "Mary Jones",
        state: "TX",
        url: "https://example.com/unknown",
      },
    ],
    articles: [
      { url: mapped, body: "Officer John Smith was arrested." },
      { url: "https://example.com/gone", body: null },
      { url: "https://example.com/new", body: "Not yet read." },
      { url: "https://example.com/none", body: "An unnamed officer." },
      { url: "https://example.com/unknown", body: "Officer Mary Jones." },
    ],
    reviews: [
      { url: mapped, officers: ["John Smith"] },
      { url: "https://example.com/none", officers: [] },
      { url: "https://example.com/unknown", officers: ["Mary Jones"] },
    ],
  });
  try {
    const logged: string[] = [];
    const result = await run(logged);
    // Spec "Left out before names are looked for": only the row whose names
    // were looked for gets a left-out line.
    const leftOut = logged.filter((line) => line.includes("left out"));
    expect(leftOut).toHaveLength(1);
    expect(leftOut[0]).toContain("https://example.com/unknown");
    for (const url of ["gone", "new", "none"])
      expect(
        logged.filter((line) => line.includes(`https://example.com/${url}`)),
      ).toEqual([]);
    expect(result.accounting).toEqual([
      {
        input: "GENERAL rows",
        read: 8,
        emitted: 2,
        reported: 1,
        notSelected: {
          "article could not be retrieved": 1,
          "article not read": 1,
          "article supports no officer identity": 1,
          "no officer linked": 2,
          "total row": 0,
          "heading row": 0,
          "row with only a link": 0,
        },
      },
    ]);
    expect(
      Object.fromEntries(result.artifacts.map((a) => [a.kind, a.records]))
        .LicensingAuthorities,
    ).toEqual({
      tx: {
        metadata: {
          action: "PATCH",
          selector: { location_path: { path: "/tx/" } },
          defects: [],
        },
        spec: {},
      },
      mn: {
        metadata: {
          action: "PATCH",
          selector: { location_path: { path: "/mn/" } },
          defects: [
            {
              code: "tracker-entry-without-link",
              type: "warning",
              field: "coverage_links",
              value: {
                name: "Ann Lee",
                title: "Officer",
                state: "MN",
                category: "SA",
                outcome: "Arrest",
              },
              message:
                "The Police Sexual Violence Project arrest tracker lists Ann Lee in MN with no link to a news report, so the entry is not listed here.",
              evidence: [
                { workbook: spreadsheets[1].url, sheet: "GENERAL", row: 5 },
              ],
              source_namespace: "org/psvproject/arrest-tracker",
              source_record_id: "spreadsheet.json#5",
            },
          ],
        },
        spec: {},
      },
      or: {
        metadata: {
          action: "PATCH",
          selector: { location_path: { path: "/or/" } },
          defects: [],
        },
        spec: {},
      },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("counts total rows and heading rows apart and reports neither (owner, 2026-12-21)", async () => {
  const label = { state: "", url: null, title: "", category: "", outcome: "" };
  const { dir, run } = await trackerFixture({
    rows: [
      { row: 4, name: "John Smith", state: "TX", url: mapped },
      { ...label, row: 390, name: "Year End: 388" },
      { ...label, row: 391, name: "Investigation Without Outcome:" },
    ],
    articles: [{ url: mapped, body: "Officer John Smith was arrested." }],
    reviews: [{ url: mapped, officers: ["John Smith"] }],
  });
  try {
    expect((await run()).accounting).toMatchObject([
      {
        read: 3,
        emitted: 1,
        reported: 0,
        notSelected: { "total row": 1, "heading row": 1 },
      },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("throws naming a row with an empty link cell that names no state", async () => {
  const { dir, run } = await trackerFixture({
    rows: [
      { row: 4, name: "John Smith", state: "TX", url: mapped },
      { row: 351, name: "Unlinked Officer", state: "", url: null },
    ],
    articles: [{ url: mapped, body: "Officer John Smith was arrested." }],
    reviews: [{ url: mapped, officers: ["John Smith"] }],
  });
  try {
    await expect(run()).rejects.toThrow(
      'org/psvproject/arrest-tracker: spreadsheet.json GENERAL row 351 has an empty link cell and names no state: "Unlinked Officer"',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("throws on a article-facts.json entry whose URL is not in articles.json", async () => {
  const { dir, run } = await trackerFixture({
    rows: [{ row: 4, name: "John Smith", state: "TX", url: mapped }],
    articles: [{ url: mapped, body: "Officer John Smith was arrested." }],
    reviews: [
      { url: mapped, officers: ["John Smith"] },
      { url: "https://example.com/removed", officers: [] },
    ],
  });
  try {
    await expect(run()).rejects.toThrow(
      "org/psvproject/arrest-tracker: article-facts.json entry is not in articles.json: https://example.com/removed",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("throws on a row whose article is not in articles.json and on an article no row cites", async () => {
  const uncited = await trackerFixture({
    rows: [{ row: 4, name: "John Smith", state: "TX", url: mapped }],
    articles: [
      { url: mapped, body: "Officer John Smith was arrested." },
      { url: "https://example.com/uncited", body: null },
    ],
    reviews: [],
  });
  const missing = await trackerFixture({
    rows: [
      { row: 4, name: "John Smith", state: "TX", url: mapped },
      {
        row: 5,
        name: "Ann Lee",
        state: "MN",
        url: "https://example.com/absent",
      },
    ],
    articles: [{ url: mapped, body: "Officer John Smith was arrested." }],
    reviews: [],
  });
  try {
    await expect(uncited.run()).rejects.toThrow(
      "org/psvproject/arrest-tracker: no workbook row cites the article https://example.com/uncited",
    );
    await expect(missing.run()).rejects.toThrow(
      "org/psvproject/arrest-tracker: spreadsheet.json GENERAL row 5 cites an article that is not in articles.json: https://example.com/absent",
    );
  } finally {
    await rm(uncited.dir, { recursive: true, force: true });
    await rm(missing.dir, { recursive: true, force: true });
  }
});

it("links an officer at a Minnesota agency to the MN POST roster agency_personnel row keyed by agency and license", async () => {
  const mnNamespace = "com/site/my/mnitservices/post-license-search";
  const namespace = "org/psvproject/arrest-tracker";
  const mnDir = await mkdtemp(path.join(tmpdir(), "mn-post-roster-"));
  const dir = await mkdtemp(path.join(tmpdir(), "officer-mn-"));
  try {
    const mnFiles = {
      "agency-ids.yaml": "Example Police Department:\n  id: a2jEXAMPLE\n",
      "example-police-department-000000000001.roster.json": JSON.stringify([
        {
          name: "Smith, John",
          contactId: "0031",
          licenseId: "a2jLIC31",
          licenseType: "Peace Officer",
          status: "Active",
          originalLicenseIssueDate: "2010-05-01",
        },
      ]),
    };
    for (const [name, content] of Object.entries(mnFiles))
      await writeFile(path.join(mnDir, name), content);
    const mn = await mnPostTransform({
      paths: Object.keys(mnFiles).map((name) => path.join(mnDir, name)),
      readXlsx: async () => [],
      state: "/unused",
      emit: async () => {},
    });
    const roster = mn.artifacts.find(
      (artifact) => artifact.kind === "AgencyPersonnel",
    )!.records;
    const rowKey = "a2jEXAMPLE|a2jLIC31";
    expect(Object.keys(roster)).toEqual([rowKey]);

    // The ledger after import: the MN POST agency and roster agency_personnel row each have
    // a canonical id under their MN POST source names.
    const canonical = new Map<string, string>([
      [`${mnNamespace}|Agency|a2jEXAMPLE`, "agency-canonical"],
      [`${mnNamespace}|AgencyPersonnel|${rowKey}`, "roster-row-canonical"],
    ]);
    const sourceNameOf = new Map<string, string>();
    const ledger = {
      read: async (ns: string, kind: string, sourceName: string) =>
        canonical.get(`${ns}|${kind}|${sourceName}`),
      sourceIdFor: async (ns: string, kind: string, canonicalId: string) => {
        const key = `${ns}|${kind}|${canonicalId}`;
        // A source name that does not hold the canonical id, so the search
        // of the manifest below can find a canonical id only if one leaks.
        const sourceName =
          sourceNameOf.get(key) ?? `${kind}-source-${sourceNameOf.size + 1}`;
        sourceNameOf.set(key, sourceName);
        canonical.set(`${ns}|${kind}|${sourceName}`, canonicalId);
        return sourceName;
      },
    } as unknown as SourceNameToCanonicalIdLedger;
    const client = {
      query: async (sql: string, values: unknown[]) => {
        if (sql.includes("state_filing_period")) {
          expect(values).toEqual(["agency-canonical"]);
          return {
            rows: [
              {
                id: "agency-canonical",
                name: "Example Police Department",
                location_path: "/mn/example/",
                filing_years: 6,
                size: 1,
              },
            ],
          };
        }
        if (sql.includes("from agency_personnel")) {
          expect(values).toEqual(["agency-canonical"]);
          return {
            rows: [
              {
                agency_personnel_id: canonical.get(
                  `${mnNamespace}|AgencyPersonnel|${rowKey}`,
                ),
                title: null,
                start_date: AgencyPersonnelSpec.parse(roster[rowKey].spec)
                  .start_date,
                end_date: null,
                personnel_id: "0031",
                first_name: "John",
                middle_name: null,
                last_name: "Smith",
                suffix: null,
              },
            ],
          };
        }
        return {
          rows: (values[0] as string[]).includes("example police department")
            ? [
                {
                  id: "agency-canonical",
                  address: "1 Main St",
                  city: "Example",
                  state: "MN",
                  zip_code: "55111",
                },
              ]
            : [],
        };
      },
    } as unknown as DatabaseClient;
    const data = createTransformDataContext({
      client,
      ledger,
      namespace,
      readNames: async () => [],
      logger: { info() {} },
      cache: createCallCache({ rootDir: dir, namespace }),
      commandId: "transform-1",
      intakeVersion: () => "test",
      now: () => new Date(),
    });

    const agency = await data.resolveAgency!({
      agencyName: "Example Police Department",
    });
    const [[person]] = (await data.resolvePersonnel([
      {
        record: "https://example.com/mn-article",
        agencyIds: [agency!.agencyId],
        text: "John Smith",
        recordDate: null,
      },
    ])) as [[{ agencyPersonnelId: string }]];
    expect(
      await ledger.read(namespace, "AgencyPersonnel", person.agencyPersonnelId),
    ).toBe(canonical.get(`${mnNamespace}|AgencyPersonnel|${rowKey}`));

    const url = "https://example.com/mn-article";
    const body = "Officer John Smith worked for Example Police Department.";
    await writeFile(path.join(dir, "article.html"), body);
    await writeFile(
      path.join(dir, "articles.json"),
      JSON.stringify([
        {
          url,
          retrievedAt: "2026-01-01T00:00:00Z",
          finalUrl: null,
          status: 200,
          error: null,
          title: "Report",
          sha256: digest(body),
          bodyFile: "article.html",
          textFile: "article.txt",
        },
      ]),
    );
    await writeFile(
      path.join(dir, "spreadsheet.json"),
      JSON.stringify({
        url: spreadsheets[1].url,
        rows: [
          {
            row: 4,
            title: "Officer",
            category: "SA",
            outcome: "Arrest",
            linkText: "",
            name: "John Smith",
            state: "MN",
            url,
          },
        ],
      }),
    );
    await writeFile(
      path.join(dir, "article-facts.json"),
      JSON.stringify([
        facts(url, digest(body), [
          officer("John Smith", {
            passages: [body],
            employment: [job({ state: "MN", passages: [body] })],
          }),
        ]),
      ]),
    );
    const result = await transform({
      paths: [
        path.join(dir, "spreadsheet.json"),
        path.join(dir, "articles.json"),
      ],
      state: dir,
      emit: async () => {},
      readXlsx,
      data,
    });
    const links = Object.values(
      result.artifacts.find(
        (artifact) => artifact.kind === "CoverageLinkAgencyPersonnel",
      )!.records,
    );
    expect(links).toHaveLength(1);
    expect(links[0].spec).toMatchObject({
      agency_personnel_id: person.agencyPersonnelId,
    });
    // config-driven-source-import: the manifest carries no canonical ids.
    const manifest = JSON.stringify(result);
    expect(manifest).not.toContain("roster-row-canonical");
    expect(manifest).not.toContain("agency-canonical");
  } finally {
    await rm(mnDir, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

it.each(brokenAnswerCounts)(
  "stops when the officer matcher gives %s answers",
  async (_label, change) => {
    const dir = await mkdtemp(path.join(tmpdir(), "officer-transform-"));
    const body = "Officer John Smith worked for Example Police Department.";
    await writeFile(path.join(dir, "article.html"), body);
    await writeFile(path.join(dir, "article.txt"), body);
    await writeFile(
      path.join(dir, "articles.json"),
      JSON.stringify([
        {
          url: "https://example.com/article",
          retrievedAt: "2026-01-01T00:00:00Z",
          finalUrl: null,
          status: 200,
          error: null,
          title: "Report",
          sha256: digest(body),
          bodyFile: "article.html",
          textFile: "article.txt",
        },
      ]),
    );
    await writeFile(
      path.join(dir, "spreadsheet.json"),
      JSON.stringify({
        url: spreadsheets[1].url,
        rows: [
          {
            row: 4,
            title: "Officer",
            category: "SA",
            outcome: "Arrest",
            linkText: "",
            name: "John Smith",
            state: "TX",
            url: "https://example.com/article",
          },
        ],
      }),
    );
    await writeFile(
      path.join(dir, "article-facts.json"),
      JSON.stringify([
        facts("https://example.com/article", digest(body), [
          officer("John Smith", {
            passages: [body],
            employment: [job({ passages: [body] })],
          }),
        ]),
      ]),
    );
    try {
      const resolveAgency = async () => ({ agencyId: "agency-1" });
      const { message, error } = await brokenAnswers(
        "org/psvproject/arrest-tracker",
        personnelResolver(() => "officer-1"),
        change,
        (broken) =>
          transform({
            paths: [
              path.join(dir, "spreadsheet.json"),
              path.join(dir, "articles.json"),
              path.join(dir, "articles", "nested.html"),
            ],
            state: dir,
            emit: async () => {},
            readXlsx,
            data: { resolveAgency, ...broken },
          }),
      );
      expect(error.message).toBe(message);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

it("keeps every record's key when a row is added above: a row's identity is its article link (owner, 2026-11-19)", async () => {
  const other = "https://example.com/other";
  const keys = async (rows: FixtureRow[]) => {
    const { dir, run } = await trackerFixture({
      rows,
      articles: [
        { url: mapped, body: "Officer John Smith was arrested." },
        { url: other, body: "Officer Mary Jones." },
      ].filter((article) => rows.some((row) => row.url === article.url)),
      reviews: [
        { url: mapped, officers: ["John Smith"] },
        { url: other, officers: ["Mary Jones"] },
      ].filter((review) => rows.some((row) => row.url === review.url)),
    });
    try {
      const result = await run();
      return Object.fromEntries(
        result.artifacts
          .filter((artifact) => artifact.kind !== "LicensingAuthorities")
          .map((artifact) => [artifact.kind, Object.keys(artifact.records)]),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  const before = await keys([
    { row: 4, name: "John Smith", state: "TX", url: mapped },
  ]);
  const after = await keys([
    { row: 4, name: "Mary Jones", state: "TX", url: other },
    { row: 5, name: "John Smith", state: "TX", url: mapped },
  ]);
  expect(before.CoverageLinks).toHaveLength(1);
  expect(after).toEqual(before);
});

it("counts a row that holds only a link as not selected, and emits nothing for its article (owner, 2026-11-19)", async () => {
  const onlyLink = {
    name: "",
    state: "",
    title: "",
    category: "",
    outcome: "",
  };
  const investigated = "https://example.com/investigated";
  const { dir, run } = await trackerFixture({
    rows: [
      { row: 4, name: "John Smith", state: "TX", url: mapped },
      { ...onlyLink, row: 357, url: investigated },
      // A row with only a link to an article that a full row also cites.
      { ...onlyLink, row: 358, url: mapped },
    ],
    articles: [
      { url: mapped, body: "Officer John Smith was arrested." },
      { url: investigated, body: "Officer John Smith is investigated." },
    ],
    reviews: [
      { url: mapped, officers: ["John Smith"] },
      { url: investigated, officers: ["John Smith"] },
    ],
  });
  try {
    const result = await run();
    expect(result.accounting).toEqual([
      {
        input: "GENERAL rows",
        read: 3,
        emitted: 1,
        reported: 0,
        notSelected: {
          "article could not be retrieved": 0,
          "article not read": 0,
          "article supports no officer identity": 0,
          "no officer linked": 0,
          "total row": 0,
          "heading row": 0,
          "row with only a link": 2,
        },
      },
    ]);
    const links = result.artifacts.find(
      (artifact) => artifact.kind === "CoverageLinks",
    )!.records;
    expect(Object.values(links).map((link) => link.spec)).toMatchObject([
      { url: mapped },
    ]);
    expect(JSON.stringify(Object.values(links))).not.toContain("358");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
