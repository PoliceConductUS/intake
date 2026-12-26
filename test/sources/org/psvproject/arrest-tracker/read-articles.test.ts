import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import type { InferenceClient } from "../../../../../src/shared/services/inference-client.js";
import {
  accusedOfficers,
  readArticles,
  type ArticleFacts,
} from "../../../../../sources/org/psvproject/arrest-tracker/read-articles.js";
import type { Article } from "../../../../../sources/org/psvproject/arrest-tracker/acquire.js";
import { facts, job, person } from "./article-facts-fixture.js";

const URL = "https://example.com/article";
const PAGE =
  "John Smith Jr. was charged Friday. He was a deputy with the Example County Sheriff's Office.";
const row = {
  row: 4,
  name: "John Smith",
  title: "Deputy",
  state: "TX",
  category: "",
  outcome: "",
  linkText: "",
  url: URL,
};
const accusation = {
  summary: "Accused of assaulting an adult.",
  status: "charged" as const,
  date: null,
  conductDate: null,
  charges: [],
  outcome: null,
  court: null,
  caseNumber: null,
  passages: ["was charged Friday"],
};
const agency = {
  name: "Example County Sheriff's Office",
  state: "TX",
  involvement: ["employer" as const],
  passages: ["Example County Sheriff's Office"],
};
const smith = person("John Smith Jr.", {
  passages: ["John Smith Jr. was charged Friday."],
  employment: [
    job({ passages: ["a deputy with the Example County Sheriff's Office"] }),
  ],
  accusations: [accusation],
});

async function read(
  answer: unknown,
  options: {
    article?: Partial<Article>;
    page?: string;
    previous?: ArticleFacts[];
  } = {},
) {
  const dir = await mkdtemp(path.join(tmpdir(), "read-articles-"));
  await writeFile(path.join(dir, "a.txt"), options.page ?? PAGE);
  const article: Article = {
    url: URL,
    retrievedAt: "2026-12-11T00:00:00.000Z",
    status: 200,
    finalUrl: URL,
    bodyFile: "a.html",
    sha256: "page-digest",
    textFile: "a.txt",
    title: "Deputy charged",
    error: null,
    ...options.article,
  };
  const ask = vi.fn().mockResolvedValue(answer);
  const log: string[] = [];
  const result = await readArticles(
    [article],
    [row, { ...row, name: "Someone Else", url: "https://example.com/other" }],
    dir,
    { structuredAnswer: ask, skips: () => [] } as unknown as InferenceClient,
    options.previous,
    (message) => log.push(message),
  );
  return { result, ask, log: log.join("\n") };
}
const succeeded = (
  people: unknown[] = [],
  agencies: unknown[] = [],
): unknown => ({
  status: "succeeded",
  value: { publishedOn: "2026-12-11", people, agencies },
});

describe("reading an article", () => {
  test.each([
    ["is present", "a.txt"],
    ["is missing", "missing.txt"],
  ])(
    "stops on an article with a text file but no SHA-256, whether the text file %s",
    async (_label, textFile) => {
      await expect(
        read(succeeded([smith], [agency]), {
          article: { sha256: null, textFile },
        }),
      ).rejects.toThrow(
        `org/psvproject/arrest-tracker: article ${URL} has a text file but no SHA-256 (invariant broken).`,
      );
    },
  );

  test("asks with the article's own tracker rows and keeps everything it says", async () => {
    const { result, ask } = await read(succeeded([smith], [agency]));
    expect(JSON.parse(ask.mock.calls[0][0].text)).toEqual({
      url: URL,
      tracker: [{ name: "John Smith", title: "Deputy", state: "TX" }],
      articleTitle: "Deputy charged",
      article: PAGE,
    });
    expect(result).toEqual([
      {
        url: URL,
        sha256: "page-digest",
        reader: expect.stringMatching(/^[0-9a-f]{64}$/),
        publishedOn: "2026-12-11",
        people: [smith],
        agencies: [agency],
      },
    ]);
  });

  test("keeps only passages that are in the article, and entries that have one", async () => {
    const invented = ["Smith admitted everything."];
    const { result, log } = await read(
      succeeded(
        [
          {
            ...smith,
            passages: [...smith.passages, ...invented],
            employment: [...smith.employment, job({ passages: invented })],
            accusations: [accusation, { ...accusation, passages: invented }],
          },
        ],
        [agency, { ...agency, name: "Invented Police", passages: invented }],
      ),
    );
    expect(result[0].people).toEqual([smith]);
    expect(result[0].agencies).toEqual([agency]);
    expect(log).toContain("Left out Invented Police");
  });

  test.each([
    ["no passage is in the article", ["Smith admitted everything."]],
    ["no passage names them", ["was charged Friday"]],
  ])("leaves a person out when %s", async (_name, passages) => {
    const { result, log } = await read(succeeded([{ ...smith, passages }]));
    expect(result[0].people).toEqual([]);
    expect(log).toContain("Left out John Smith Jr.");
  });

  test("does not take a last name inside a longer word for the person", async () => {
    const page = "The fleet was charged. Deputy Lee's badge was taken.";
    const lee = (passage: string) =>
      read(
        succeeded([person("Ann Lee", { passages: [passage], employment: [] })]),
        { page },
      );
    expect((await lee("The fleet was charged.")).result[0].people).toEqual([]);
    expect(
      (await lee("Deputy Lee's badge was taken.")).result[0].people,
    ).toHaveLength(1);
  });

  test.each([
    [
      { status: "failed", error: { kind: "item", message: "No fit." } },
      "No fit.",
    ],
    [
      { status: "skipped", service: "claude-code", retryAfter: "later" },
      "claude-code is down until later",
    ],
  ])("gives no facts without an answer", async (answer, reason) => {
    const { result, log } = await read(answer);
    expect(result).toEqual([]);
    expect(log).toContain(reason);
  });

  test("stops on an answer of a changed shape, naming the article (owner, 2026-12-22)", async () => {
    await expect(
      read({
        status: "failed",
        error: { kind: "shape", message: "The answer does not fit." },
      }),
    ).rejects.toThrow(/https?:.*changed shape.*The answer does not fit\./);
  });

  test("does not ask about an article that could not be downloaded", async () => {
    const { result, ask } = await read(succeeded(), {
      article: { error: "HTTP 404", textFile: null },
    });
    expect(result).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("an article read before", () => {
  const before = async (people: unknown[] = [smith]) =>
    (await read(succeeded(people, people.length > 0 ? [agency] : []))).result;

  test("is not read again when the page changed around its passages", async () => {
    const previous = await before();
    const { result, ask } = await read(succeeded(), {
      previous,
      page: `New advertisement. ${PAGE} Today's weather.`,
      article: { sha256: "new-digest" },
    });
    expect(ask).not.toHaveBeenCalled();
    expect(result).toEqual([{ ...previous[0], sha256: "new-digest" }]);
  });

  test.each([
    ["a passage is gone", { page: "The charge was dropped." }, undefined],
    ["it was read with other instructions", {}, "older-reader"],
  ])("is read again when %s", async (_name, options, reader) => {
    const previous = (await before()).map((entry) => ({
      ...entry,
      reader: reader ?? entry.reader,
    }));
    const { ask } = await read(succeeded(), { ...options, previous });
    expect(ask).toHaveBeenCalledOnce();
  });

  test("with nothing quoted is read again only when the page changed", async () => {
    const previous = await before([]);
    expect((await read(succeeded(), { previous })).ask).not.toHaveBeenCalled();
    const changed = { previous, article: { sha256: "new-digest" } };
    expect((await read(succeeded(), changed)).ask).toHaveBeenCalledOnce();
  });

  test("keeps its facts when the page can no longer be downloaded", async () => {
    const previous = await before();
    const { result } = await read(succeeded(), {
      previous,
      article: { error: "HTTP 404", textFile: null, sha256: null },
    });
    expect(result).toEqual(previous);
  });
});

describe("the officers to match", () => {
  const agencies = (...employment: ReturnType<typeof job>[]) =>
    accusedOfficers(
      facts(URL, "page-digest", [person("John Smith", { employment })]),
    ).map((officer) => officer.agency);

  test("are the accused people only", () => {
    expect(
      accusedOfficers(
        facts(URL, "page-digest", [
          person("John Smith"),
          person("Ann Lee", { involvement: "other" }),
        ]),
      ).map((officer) => officer.name),
    ).toEqual(["John Smith"]);
  });

  test("have the agency they worked for when the conduct happened", () => {
    expect(
      agencies(
        job({ agency: "Newest" }),
        job({ agency: "Then", duringConduct: "yes" }),
      ),
    ).toEqual(["Then"]);
  });

  test("have every agency they worked for when the conduct happened", () => {
    expect(
      agencies(
        job({ agency: "First", duringConduct: "yes" }),
        job({ agency: "Possible" }),
        job({ agency: "Second", duringConduct: "yes" }),
      ),
    ).toEqual(["First", "Second"]);
  });

  test("never have an agency they did not work for when the conduct happened", () => {
    const later = job({ agency: "Later", duringConduct: "no" });
    expect(agencies(later, job({ agency: "Possible" }))).toEqual(["Possible"]);
    expect(agencies(later)).toEqual([]);
  });

  test("have the latest conduct date that can be read, else the article's date, and the dates that cannot", () => {
    const dated = (
      conductDates: (string | null)[],
      publishedOn: string | null = "2024-06-01",
    ) => {
      const [officer] = accusedOfficers({
        ...facts(URL, "page-digest", [
          person("John Smith", {
            accusations: conductDates.map((conductDate) => ({
              ...accusation,
              conductDate,
            })),
          }),
        ]),
        publishedOn,
      });
      return [officer!.recordDate, officer!.skippedDates];
    };
    expect(dated(["2020-03-01", "2021", "2021-04-05"])).toEqual(["2021", []]);
    expect(dated(["2023-02-30", "2019-05"])).toEqual([
      "2019-05",
      ["2023-02-30"],
    ]);
    expect(dated(["2021-05", "2021", "2023-13"])).toEqual([
      "2021",
      ["2023-13"],
    ]);
    expect(dated(["2023-13"])).toEqual(["2024-06-01", ["2023-13"]]);
    // A publication date that is not a real date is not used.
    expect(dated([], "2024-02-30")).toEqual([null, []]);
    expect(dated([], "2024-13")).toEqual([null, []]);
    expect(dated([], "2024-02")).toEqual(["2024-02", []]);
    expect(dated(["2023-02-30", null])).toEqual(["2024-06-01", ["2023-02-30"]]);
    expect(dated([], null)).toEqual([null, []]);
  });

  test("have the most recent agency when the article does not say", () => {
    expect(
      agencies(job({ agency: "Newest" }), job({ agency: "Oldest" })),
    ).toEqual(["Newest"]);
  });
});
