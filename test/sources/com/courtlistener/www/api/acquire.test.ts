import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  acquire,
  findCase,
  shortForms,
} from "../../../../../../sources/com/courtlistener/www/api/acquire.js";
import { transform } from "../../../../../../sources/com/courtlistener/www/api/transform.js";
import { readXlsx } from "../../../../../../src/cli/transform/read-xlsx.js";
import type {
  AcquireAgencyNames,
  AcquireAgencyRecord,
} from "../../../../../../src/cli/transform/source-transform.js";
import {
  createCourtListenerClient,
  docketEntriesRequest,
  docketPartiesRequest,
  docketRequest,
} from "../../../../../../src/shared/services/courtlistener-client.js";
import {
  fakeFetch,
  harness,
  START,
  unusedServiceClients,
  type FakeAnswer,
  type Harness,
} from "../../../../../shared/services/harness.js";
import { personnelResolver } from "../../../../personnel-resolver.js";

const DAY_MS = 86_400_000;
const AFTER_120_DAYS = new Date(Date.parse(START) + 120 * DAY_MS).toISOString();
const IRVING_TEXT = "Plaintiff sues the Irving Police Department and others.";

const json = (body: unknown): FakeAnswer => ({
  status: 200,
  body: JSON.stringify(body),
});
const page = (results: unknown[]): FakeAnswer => json({ results, next: null });

function agency(
  agencyId: string,
  name: string,
  state = "TX",
  more: Partial<AcquireAgencyRecord> = {},
): AcquireAgencyRecord {
  return {
    agencyId,
    name,
    state,
    place: null,
    county: null,
    earliestStart: "2022-01-01",
    alternateNames: [],
    ...more,
  };
}

/** A search result: one document of a docket. */
function hit(docketId: number, documentId: number) {
  return {
    docket_id: docketId,
    id: documentId,
    document_number: "1",
    attachment_number: null,
    description: "COMPLAINT",
    short_description: "Complaint",
    entry_date_filed: "2023-04-01",
    is_available: true,
  };
}

function document(id: number, more: Record<string, unknown> = {}) {
  return {
    id,
    document_number: String(id),
    attachment_number: null,
    description: "",
    is_available: false,
    filepath_local: null,
    sha1: "",
    absolute_url: `/docket/doc/${id}/`,
    plain_text: IRVING_TEXT,
    ...more,
  };
}

function entry(
  number: number | null,
  description: string,
  documents: Record<string, unknown>[],
  date: string | null = "2023-04-01",
) {
  return {
    entry_number: number,
    date_filed: date,
    description,
    recap_documents: documents,
  };
}

/** The docket entries of a case whose only entry is its complaint. */
const complaintOnly = (documentId: number, text = IRVING_TEXT) =>
  page([entry(1, "COMPLAINT", [document(documentId, { plain_text: text })])]);

function docketAnswer(docketId: number, more: Record<string, unknown> = {}) {
  return json({
    id: docketId,
    case_name: `Doe v. Agency ${docketId}`,
    docket_number: `3:23-cv-${docketId}`,
    court_id: "txnd",
    date_filed: "2023-04-01",
    date_terminated: null,
    cause: "42:1983 Civil Rights Act",
    absolute_url: `/docket/${docketId}/doe-v-agency/`,
    ...more,
  });
}

type World = {
  /** The search answer for its `q`. */
  search?: (q: string) => FakeAnswer;
  /** Successive answers; the last one repeats. */
  entries?: Record<string, FakeAnswer | FakeAnswer[]>;
  /** Successive answers; the last one repeats. */
  parties?: Record<string, FakeAnswer | FakeAnswer[]>;
  dockets?: Record<string, FakeAnswer>;
  check?: () => FakeAnswer;
};

function courtListener(world: World) {
  const asked = new Map<string, number>();
  return fakeFetch((url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/api/rest/v4/courts/") return world.check?.() ?? page([]);
    if (pathname === "/api/rest/v4/search/")
      return (world.search ?? (() => page([])))(searchParams.get("q") ?? "");
    const docketId =
      searchParams.get("docket") ??
      /^\/api\/rest\/v4\/dockets\/(\d+)\/$/.exec(pathname)?.[1] ??
      "";
    if (pathname === "/api/rest/v4/docket-entries/") {
      const answers = world.entries?.[docketId];
      if (answers === undefined) return complaintOnly(Number(docketId) * 10);
      if (!Array.isArray(answers)) return answers;
      const n = asked.get(docketId) ?? 0;
      asked.set(docketId, n + 1);
      return answers[Math.min(n, answers.length - 1)]!;
    }
    if (pathname === "/api/rest/v4/parties/")
      return (
        (() => {
          const answers = world.parties?.[docketId];
          if (!Array.isArray(answers)) return answers;
          const n = asked.get(`parties ${docketId}`) ?? 0;
          asked.set(`parties ${docketId}`, n + 1);
          return answers[Math.min(n, answers.length - 1)]!;
        })() ??
        page([{ name: "Irving Police Department" }, { name: " John Smith " }])
      );
    return world.dockets?.[docketId] ?? docketAnswer(Number(docketId));
  });
}

/** A search that returns the hits when its query has the phrase. */
function searchFor(byPhrase: Record<string, unknown[]>) {
  return (q: string) =>
    page(
      Object.entries(byPhrase)
        .filter(([phrase]) => q.includes(`"${phrase}"`))
        .flatMap(([, hits]) => hits),
    );
}

async function run(
  h: Harness,
  web: ReturnType<typeof fakeFetch>,
  agencies: AcquireAgencyRecord[],
  options: {
    deps?: Harness["deps"];
    others?: Record<string, AcquireAgencyNames[]>;
  } = {},
) {
  const sourceDir = await mkdtemp(path.join(tmpdir(), "courtlistener-out-"));
  const state = await mkdtemp(path.join(tmpdir(), "courtlistener-state-"));
  const lines: string[] = [];
  const agencyQueries: { states?: string[] }[] = [];
  const settled = await Promise.allSettled([
    acquire({
      sourceDir,
      state,
      env: {},
      data: {
        agencies: async (query) => {
          agencyQueries.push(query);
          return { items: agencies };
        },
        agencyNamesInState: async (_state, agencyId) =>
          options.others?.[agencyId] ?? [],
      },
      logger: { info: (line) => lines.push(line) },
      clients: {
        ...unusedServiceClients(),
        courtListener: createCourtListenerClient({
          ...(options.deps ?? h.deps),
          fetch: web.fetch,
          readToken: () => "fixture-token",
          maxRetries: 0,
          requestIntervalMs: 0,
        }),
      },
    }),
  ]);
  const requests = web.calls
    .map((call) => new URL(call.url))
    .filter((url) => url.pathname !== "/api/rest/v4/courts/");
  const read = async (name: string) =>
    JSON.parse(await readFile(path.join(sourceDir, name), "utf8"));
  return {
    sourceDir,
    error:
      settled[0].status === "rejected"
        ? (settled[0].reason as Error).message
        : undefined,
    files: (await readdir(sourceDir)).sort(),
    read,
    ids: async (name: string) =>
      (await read(name)).dockets.map((docket: { id: string }) => docket.id),
    requests,
    searches: requests.filter((url) => url.pathname === "/api/rest/v4/search/"),
    asked: (kind: "docket-entries" | "parties" | "dockets") =>
      requests.filter((url) => url.pathname.startsWith(`/api/rest/v4/${kind}/`))
        .length,
    lines,
    agencyQueries,
  };
}

async function transformed(sourceDir: string) {
  const manifest = await transform({
    paths: [sourceDir],
    readXlsx,
    state: sourceDir,
    emit: async () => {},
    data: {
      resolvePersonnel: personnelResolver((query) =>
        query.text === "John Smith" ? "ao-1" : undefined,
      ),
    },
  });
  const cases = manifest.artifacts.find((a) => a.kind === "CivilCases")!;
  return Object.values(cases.records).map((record) => record.spec);
}

const irving = agency("irving-1", "Irving Police Department");

describe("com/courtlistener/www/api acquire", () => {
  test("searches the complaints by the agency's names and saves each case with its parties and its complaint", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(101, 1010)] }),
    });
    const result = await run(h, web, [
      irving,
      agency("edina-1", "Edina Police Department", "MN"),
    ]);

    expect(result.error).toBeUndefined();
    expect(result.files).toEqual([
      "edina-1.dockets.json",
      "irving-1.dockets.json",
    ]);
    expect(await result.read("irving-1.dockets.json")).toEqual({
      agency: {
        id: "irving-1",
        name: "Irving Police Department",
        state: "TX",
        names: ["Irving PD", "Irving Police", "Irving Police Department"],
      },
      dockets: [
        {
          id: "101",
          case_name: "Doe v. Agency 101",
          docket_number: "3:23-cv-101",
          court: "txnd",
          date_filed: "2023-04-01",
          date_terminated: null,
          cause: "42:1983 Civil Rights Act",
          absolute_url: "/docket/101/doe-v-agency/",
          parties: ["Irving Police Department", "John Smith"],
          complaint: {
            document_number: "1010",
            absolute_url: "/docket/doc/1010/",
          },
        },
      ],
    });
    expect((await result.read("edina-1.dockets.json")).dockets).toEqual([]);
    expect(Object.fromEntries(result.searches[0]!.searchParams)).toEqual({
      type: "rd",
      q: 'plain_text:("Irving PD" OR "Irving Police" OR "Irving Police Department") AND (description:complaint OR short_description:complaint)',
      court: "txed txnd txsd txwd",
      filed_after: "2022-01-01",
    });
    expect([
      result.asked("docket-entries"),
      result.asked("parties"),
      result.asked("dockets"),
    ]).toEqual([1, 1, 1]);
  });

  test("a transform reads the saved file and gives the case", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(101, 1010)] }),
    });
    const result = await run(h, web, [irving]);
    expect(await transformed(result.sourceDir)).toMatchObject([
      { id: "txnd:3:23-cv-101", filed_date: "2023-04-01" },
    ]);
  });

  test("every request is made with a 120-day refreshAfterMs", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(101, 1010)] }),
    });
    await run(h, web, [irving]);
    const search = web.calls.find((call) => call.url.includes("/search/"))!;
    for (const request of [
      { service: "courtlistener", operation: "search", url: search.url },
      docketEntriesRequest("101"),
      docketPartiesRequest("101"),
      docketRequest("101"),
    ])
      expect(
        (await h.outcomes(request)).map((outcome) => outcome.retryAfter),
      ).toEqual([AFTER_120_DAYS]);
  });

  test("alternate names and the short forms of the stored name are searched, every spelling of a stored X Sheriffs Office", async () => {
    const h = await harness();
    const result = await run(h, courtListener({}), [
      agency("polk-1", "Polk County Sheriffs Office", "FL", {
        alternateNames: ["PCSO"],
      }),
    ]);
    expect(result.searches.map((url) => url.searchParams.get("q"))).toEqual([
      `plain_text:("PCSO" OR "Polk County Sheriff" OR "Polk County Sheriff's Department" OR "Polk County Sheriff's Office" OR "Polk County Sheriffs Department" OR "Polk County Sheriffs Office" OR "Polk County Sheriff\u2019s Department" OR "Polk County Sheriff\u2019s Office") AND (description:complaint OR short_description:complaint)`,
    ]);
    expect(result.searches[0]!.searchParams.get("court")).toBe(
      "flmd flnd flsd",
    );
  });

  test("short forms are made from the stored name only", () => {
    expect(shortForms("Irving Police Department")).toEqual([
      "Irving Police",
      "Irving PD",
    ]);
    expect(shortForms("Harris County Sheriff's Office")).toEqual([
      "Harris County Sheriff",
      "Harris County Sheriff's Department",
    ]);
    expect(shortForms("Polk County Sheriffs Office")).toEqual([
      "Polk County Sheriff",
      "Polk County Sheriff's Department",
    ]);
    expect(shortForms("Harris County Sheriff\u2019s Office")).toEqual([
      "Harris County Sheriff",
      "Harris County Sheriff's Department",
    ]);
    expect(shortForms("Harris County Constable Precinct 4")).toEqual([
      "Harris County Precinct 4 Constable",
    ]);
    expect(shortForms("Texas Department of Public Safety")).toEqual([]);
  });

  test("California's four district courts are searched without ca9", async () => {
    const h = await harness();
    const result = await run(h, courtListener({}), [
      agency("la-1", "Los Angeles Police Department", "CA"),
    ]);
    expect(result.searches[0]!.searchParams.get("court")).toBe(
      "cacd caed cand casd",
    );
  });

  test("an agency with a blank name stops the acquire, naming the agency, before any agency is searched", async () => {
    const h = await harness();
    const result = await run(h, courtListener({}), [
      agency("first", "First Police Department"),
      agency("nameless-7", "   "),
    ]);
    expect(result.error).toBe(
      "com/courtlistener/www/api: agency nameless-7 has no name.",
    );
    expect(result.requests).toEqual([]);
    expect(result.files).toEqual([]);
  });

  test("the acquire asks for every agency, with no list of states (owner, 2026-11-19)", async () => {
    const h = await harness();
    const result = await run(h, courtListener({}), [
      agency("first", "First Police Department"),
    ]);
    expect(result.error).toBeUndefined();
    expect(result.agencyQueries).toHaveLength(1);
    expect(result.agencyQueries[0]).not.toHaveProperty("states");
  });

  test("an agency in a state with no court list stops the acquire before any search", async () => {
    const h = await harness();
    const result = await run(h, courtListener({}), [
      agency("samoa-3", "Pago Pago Police Department", "AS"),
    ]);
    expect(result.error).toBe(
      'com/courtlistener/www/api: agency samoa-3 is in state "AS", which has no court list.',
    );
    expect(result.requests).toEqual([]);
  });

  test("an agency is searched from its earliest start, and from 2022 when it has none", async () => {
    const h = await harness();
    const result = await run(h, courtListener({}), [
      agency("first", "First Police Department", "TX", {
        earliestStart: "1988-11-21",
      }),
      agency("second", "Second Police Department", "TX", {
        earliestStart: null,
      }),
    ]);
    expect(
      result.searches.map((url) => url.searchParams.get("filed_after")),
    ).toEqual(["1988-11-21", "2022-01-01"]);
  });

  test("two agencies with the same names share one search from the earlier date, and each keeps the cases since its own date", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Polk County Sheriff's Office": [hit(801, 8010)] }),
      dockets: { "801": docketAnswer(801, { date_filed: "2005-03-01" }) },
    });
    const result = await run(h, web, [
      agency("old", "Polk County Sheriff's Office", "TX", {
        earliestStart: "2001-01-01",
      }),
      agency("new", "Polk County Sheriff's Office", "TX", {
        earliestStart: "2015-01-01",
      }),
    ]);
    expect(
      result.searches.map((url) => url.searchParams.get("filed_after")),
    ).toEqual(["2001-01-01"]);
    expect(await result.ids("old.dockets.json")).toEqual(["801"]);
    expect(await result.ids("new.dockets.json")).toEqual([]);
  });

  test("a case filed in 2005 returned through a 2016 amended complaint is left out of an agency whose date is 2015", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(802, 8022)] }),
      entries: {
        "802": page([
          entry(
            1,
            "COMPLAINT",
            [document(8021, { plain_text: "" })],
            "2005-02-01",
          ),
          entry(40, "AMENDED COMPLAINT", [document(8022)], "2016-05-01"),
        ]),
      },
      dockets: { "802": docketAnswer(802, { date_filed: "2005-02-01" }) },
    });
    const result = await run(h, web, [
      { ...irving, earliestStart: "2015-01-01" },
    ]);
    expect(await result.ids("irving-1.dockets.json")).toEqual([]);
  });

  test("a case found by two agencies is asked for once and saved in both files", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({
        "Houston Police Department": [hit(901, 9010)],
        "Harris County Sheriff's Office": [hit(901, 9010)],
      }),
      entries: {
        "901": complaintOnly(
          9010,
          "Houston Police Department and Harris County Sheriff's Office",
        ),
      },
    });
    const result = await run(h, web, [
      agency("hpd", "Houston Police Department"),
      agency("hcso", "Harris County Sheriff's Office"),
    ]);
    expect(result.searches).toHaveLength(2);
    expect([
      result.asked("docket-entries"),
      result.asked("parties"),
      result.asked("dockets"),
    ]).toEqual([1, 1, 1]);
    expect(await result.ids("hpd.dockets.json")).toEqual(["901"]);
    expect(await result.ids("hcso.dockets.json")).toEqual(["901"]);
  });

  test("a case is kept by an amended complaint that names the agency when the original does not", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(102, 1022)] }),
      entries: {
        "102": page([
          entry(1, "COMPLAINT", [
            document(1021, { plain_text: "A complaint about someone else." }),
          ]),
          entry(9, "FIRST AMENDED COMPLAINT", [document(1022)]),
        ]),
      },
    });
    const result = await run(h, web, [irving]);
    expect(await result.ids("irving-1.dockets.json")).toEqual(["102"]);
    expect(
      (await result.read("irving-1.dockets.json")).dockets[0].complaint,
    ).toEqual({ document_number: "1022", absolute_url: "/docket/doc/1022/" });
  });

  test("a case is left out when only a court order names the agency", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(103, 1032)] }),
      entries: {
        "103": page([
          entry(1, "COMPLAINT", [
            document(1031, { plain_text: "A complaint about someone else." }),
          ]),
          entry(20, "ORDER on the Complaint", [document(1032)]),
        ]),
      },
    });
    const result = await run(h, web, [irving]);
    expect(await result.ids("irving-1.dockets.json")).toEqual([]);
    expect(result.asked("parties")).toBe(0);
    expect(result.lines).toContain(
      "com/courtlistener/www/api: docket 103 left out: its latest complaint with text (document 1031) does not name the agency.",
    );
  });

  test("a case whose returned complaints all have no text is left out and logged, after one forced request", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(104, 1040)] }),
      entries: { "104": complaintOnly(1040, "   ") },
    });
    const result = await run(h, web, [irving]);
    expect(result.asked("docket-entries")).toBe(2);
    expect(await result.ids("irving-1.dockets.json")).toEqual([]);
    expect(result.lines).toContain(
      "com/courtlistener/www/api: docket 104 left out: no complaint with text; returned document(s) 1040 missing or blank in the docket entries.",
    );
  });

  test("a returned document missing from the saved answer asks for the entries once more, and the complaint is chosen from the new answer", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(105, 1052)] }),
      entries: {
        "105": [
          complaintOnly(1051, "A complaint about someone else."),
          page([
            entry(1, "COMPLAINT", [
              document(1051, { plain_text: "A complaint about someone else." }),
            ]),
            entry(7, "AMENDED COMPLAINT", [document(1052)]),
          ]),
        ],
      },
    });
    const result = await run(h, web, [irving]);
    expect(result.asked("docket-entries")).toBe(2);
    expect(await result.ids("irving-1.dockets.json")).toEqual(["105"]);
    expect(
      (await h.outcomes(docketEntriesRequest("105"))).map((o) => o.status),
    ).toEqual(["succeeded", "succeeded"]);
  });

  test("a failed docket-entries result gets one forced request; when that fails too no file is written for the agencies that found the case, and the acquire throws naming it", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({
        "Irving Police Department": [hit(106, 1060)],
        "Dallas Police Department": [hit(106, 1060)],
      }),
      entries: { "106": { status: 404 } },
    });
    const result = await run(h, web, [
      irving,
      agency("dallas-1", "Dallas Police Department"),
    ]);
    const failure =
      "docket 106 (Irving Police Department (irving-1), Dallas Police Department (dallas-1)): its docket entries could not be had (HTTP 404 for https://www.courtlistener.com/api/rest/v4/docket-entries/?docket=106&order_by=entry_number); try again after 2026-11-18T12:00:00.000Z";
    expect(result.error).toBe(
      `com/courtlistener/www/api: 1 case lookup(s) failed. Running the acquire again, after any time given below, makes only these:\n${failure}`,
    );
    expect(result.asked("docket-entries")).toBe(2);
    expect(result.files).toEqual([]);
    expect(result.lines).toContain(
      "com/courtlistener/www/api: docket 106: its docket entries could not be had (HTTP 404 for https://www.courtlistener.com/api/rest/v4/docket-entries/?docket=106&order_by=entry_number); try again after 2026-11-18T12:00:00.000Z.",
    );

    // The failure saved by that acquire also gets one forced request.
    const later = courtListener({
      search: searchFor({ "Irving Police Department": [hit(106, 1060)] }),
      entries: { "106": [complaintOnly(1060)] },
    });
    const again = await run(h, later, [irving], { deps: h.nextCommand() });
    expect(again.asked("docket-entries")).toBe(1);
    expect(await again.ids("irving-1.dockets.json")).toEqual(["106"]);
  });

  test.each([
    [
      "an entries page of the wrong shape",
      page([{ entry_number: 1, description: "COMPLAINT" }]),
      "docket 107 (Irving Police Department (irving-1)): its docket entries could not be read (recap_documents: Invalid input: expected array, received undefined)",
    ],
    [
      "a body that is not JSON",
      { status: 200, body: "not json" },
      "docket 107 (Irving Police Department (irving-1)): its docket entries could not be read (CourtListener's answer for https://www.courtlistener.com/api/rest/v4/docket-entries/?docket=107&order_by=entry_number does not have the expected shape.)",
    ],
    [
      "a blank entry number (owner, 2026-12-22: a changed shape)",
      page([
        { entry_number: "", description: "COMPLAINT", recap_documents: [] },
      ]),
      "docket 107 (Irving Police Department (irving-1)): its docket entries could not be read (entry_number: Invalid string: must match pattern /^\\s*\\d+\\s*$/)",
    ],
  ] as const)(
    "a docket-entries answer that cannot be read (%s) gets one forced request, then writes no file for the agencies that found the case, and the acquire throws naming it",
    async (_kind, answer, line) => {
      const h = await harness();
      const web = courtListener({
        search: searchFor({
          "Irving Police Department": [hit(107, 1070)],
          "Edina Police Department": [],
        }),
        entries: { "107": answer },
      });
      const result = await run(h, web, [
        irving,
        agency("edina-1", "Edina Police Department", "MN"),
      ]);
      expect(result.asked("docket-entries")).toBe(2);
      expect(result.files).toEqual(["edina-1.dockets.json"]);
      expect(result.error).toBe(
        `com/courtlistener/www/api: 1 case lookup(s) failed. Running the acquire again, after any time given below, makes only these:\n${line}`,
      );
    },
  );

  test.each([
    [
      "parties",
      { parties: { "108": { status: 404 } } },
      "its parties could not be had (HTTP 404 for https://www.courtlistener.com/api/rest/v4/parties/?docket=108)",
    ],
    [
      "dockets",
      { dockets: { "108": { status: 404 } } },
      "its docket could not be had (HTTP 404 for https://www.courtlistener.com/api/rest/v4/dockets/108/)",
    ],
  ] as const)(
    "a %s request that fails for that case writes no file for the agencies that found it, and the acquire throws naming it",
    async (_kind, world, reason) => {
      const h = await harness();
      const web = courtListener({
        search: searchFor({
          "Irving Police Department": [hit(108, 1080)],
          "Dallas Police Department": [hit(108, 1080)],
          "Edina Police Department": [],
        }),
        entries: {
          "108": complaintOnly(
            1080,
            "Irving Police Department and Dallas Police Department",
          ),
        },
        ...world,
      });
      const result = await run(h, web, [
        irving,
        agency("dallas-1", "Dallas Police Department"),
        agency("edina-1", "Edina Police Department", "MN"),
      ]);
      expect(result.error).toBe(
        `com/courtlistener/www/api: 1 case lookup(s) failed. Running the acquire again, after any time given below, makes only these:\ndocket 108 (Irving Police Department (irving-1), Dallas Police Department (dallas-1)): ${reason}; try again after 2026-11-18T12:00:00.000Z`,
      );
      expect(result.files).toEqual(["edina-1.dockets.json"]);
      expect(result.lines).toContain(
        `com/courtlistener/www/api: docket 108: ${reason}; try again after 2026-11-18T12:00:00.000Z.`,
      );
      // A fresh answer gets no forced request (owner, 2026-12-21).
      expect(result.asked("parties")).toBe(1);
    },
  );

  test.each([["not json"], ['{"results":"x"}']])(
    "a fresh parties answer of 200 with the body %s cannot be read: no forced request (owner, 2026-12-21), and the case fails with no time to try again (ruling A, 2026-12-20)",
    async (body) => {
      const h = await harness();
      const web = courtListener({
        search: searchFor({ "Irving Police Department": [hit(108, 1080)] }),
        entries: { "108": complaintOnly(1080, "Irving Police Department") },
        parties: { "108": { status: 200, body } },
      });
      const result = await run(h, web, [irving]);
      const reason =
        "its parties could not be read (CourtListener's answer for https://www.courtlistener.com/api/rest/v4/parties/?docket=108 does not have the expected shape.)";
      expect(result.error).toBe(
        `com/courtlistener/www/api: 1 case lookup(s) failed. Running the acquire again, after any time given below, makes only these:\ndocket 108 (Irving Police Department (irving-1)): ${reason}`,
      );
      expect(result.files).toEqual([]);
      expect(result.asked("parties")).toBe(1);
    },
  );

  test.each([["not json"], ["[1]"]])(
    "a fresh docket answer of 200 with the body %s cannot be read: the case fails with no time to try again (ruling A)",
    async (body) => {
      const h = await harness();
      const web = courtListener({
        search: searchFor({ "Irving Police Department": [hit(108, 1080)] }),
        entries: { "108": complaintOnly(1080, "Irving Police Department") },
        dockets: { "108": { status: 200, body } },
      });
      const result = await run(h, web, [irving]);
      expect(result.error).toBe(
        "com/courtlistener/www/api: 1 case lookup(s) failed. Running the acquire again, after any time given below, makes only these:\ndocket 108 (Irving Police Department (irving-1)): its docket could not be read (CourtListener's answer for https://www.courtlistener.com/api/rest/v4/dockets/108/ does not have the expected shape.)",
      );
      expect(result.files).toEqual([]);
      expect(result.asked("dockets")).toBe(1);
    },
  );

  test("a saved docket file that is not JSON gets one forced request, and a good answer is used (owner, 2026-12-22)", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(109, 1090)] });
    const entries = { "109": complaintOnly(1090, "Irving Police Department") };
    await run(h, courtListener({ search, entries }), [irving]);
    const request = docketRequest("109");
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    const bytes = await h.deps.cache.writeBinaryFile({
      bytes: Buffer.from("not json"),
      contentType: "application/json",
      extension: "json",
      origin: {
        kind: "download",
        url: request.url,
        retrievedAt: "2026-11-17T12:00:00.000Z",
        httpStatus: 200,
      },
    });
    const { response: _response, ...rest } = saved!;
    await h.deps.cache.appendOutcome(request, {
      ...rest,
      file: bytes.envelope.spec.sha256,
    });
    const later = await run(h, courtListener({ search, entries }), [irving], {
      deps: h.nextCommand(),
    });
    expect(later.error).toBeUndefined();
    expect(await later.ids("irving-1.dockets.json")).toEqual(["109"]);
  });

  test.each([
    ["not JSON", "not json"],
    ["a docket that does not fit", JSON.stringify({ case_name: 5 })],
  ])(
    "a saved docket answer that is %s and a broken forced answer fail the case after one docket request, with the forced answer's reason (owner, 2026-12-22)",
    async (_kind, savedBody) => {
      const h = await harness();
      const search = searchFor({
        "Irving Police Department": [hit(110, 1100)],
      });
      const entries = {
        "110": complaintOnly(1100, "Irving Police Department"),
      };
      await run(
        h,
        courtListener({
          search,
          entries,
          dockets: { "110": { status: 200, body: savedBody } },
        }),
        [irving],
      );
      const later = await run(
        h,
        courtListener({
          search,
          entries,
          dockets: { "110": { status: 200, body: "[1]" } },
        }),
        [irving],
        { deps: h.nextCommand() },
      );
      expect(later.asked("dockets")).toBe(1);
      expect(later.files).toEqual([]);
      expect(later.error).toMatch(
        /docket 110 \(Irving Police Department \(irving-1\)\): its docket could not be read \(CourtListener's answer for \S+ does not have the expected shape\.\)$/,
      );
    },
  );

  test("a saved docket that does not fit gets one forced request, and a good answer is used (owner, 2026-12-22)", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(111, 1110)] });
    const entries = { "111": complaintOnly(1110, "Irving Police Department") };
    await run(
      h,
      courtListener({
        search,
        entries,
        dockets: {
          "111": { status: 200, body: JSON.stringify({ case_name: 5 }) },
        },
      }),
      [irving],
    );
    const later = await run(h, courtListener({ search, entries }), [irving], {
      deps: h.nextCommand(),
    });
    expect(later.asked("dockets")).toBe(1);
    expect(later.error).toBeUndefined();
    expect(await later.ids("irving-1.dockets.json")).toEqual(["111"]);
  });

  test("a parties answer of 200 that cannot be read, saved by an earlier acquire, gets one forced request, and a good answer is used", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(108, 1080)] });
    const entries = {
      "108": complaintOnly(1080, "Irving Police Department"),
    };
    await run(
      h,
      courtListener({
        search,
        entries,
        parties: { "108": { status: 200, body: "not json" } },
      }),
      [irving],
    );
    const later = courtListener({ search, entries });
    const result = await run(h, later, [irving], { deps: h.nextCommand() });
    expect(result.asked("parties")).toBe(1);
    expect(result.error).toBeUndefined();
    expect(await result.ids("irving-1.dockets.json")).toEqual(["108"]);
  });

  test.each([
    ["no address", { absolute_url: undefined }, "its docket has no address"],
    ["a blank address", { absolute_url: "" }, "its docket has no address"],
    ["no court", { court_id: undefined }, "its docket has no court"],
    [
      "a blank docket number",
      { docket_number: "" },
      "its docket has no docket number",
    ],
    ["a blank court", { court_id: " " }, "its docket has no court"],
    [
      "no docket number",
      { docket_number: null },
      "its docket has no docket number",
    ],
  ])(
    "a docket answer with %s leaves the case out of every file and logs it",
    async (_kind, fields, reason) => {
      const h = await harness();
      const web = courtListener({
        search: searchFor({ "Irving Police Department": [hit(108, 1080)] }),
        entries: { "108": complaintOnly(1080) },
        dockets: { "108": docketAnswer(108, fields) },
      });
      const result = await run(h, web, [irving]);
      expect(result.error).toBeUndefined();
      expect(await result.ids("irving-1.dockets.json")).toEqual([]);
      expect(result.lines).toContain(
        `com/courtlistener/www/api: docket 108 left out: ${reason}.`,
      );
    },
  );

  test("a termination date of only spaces is no date", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(108, 1080)] }),
      entries: { "108": complaintOnly(1080) },
      dockets: { "108": docketAnswer(108, { date_terminated: "  " }) },
    });
    const result = await run(h, web, [irving]);
    expect(result.error).toBeUndefined();
    expect(await result.read("irving-1.dockets.json")).toMatchObject({
      dockets: [{ id: "108", date_terminated: null }],
    });
  });

  test("a real-day termination date with spaces around it is that day", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(108, 1080)] }),
      entries: { "108": complaintOnly(1080) },
      dockets: {
        "108": docketAnswer(108, { date_terminated: " 2023-01-01 " }),
      },
    });
    const result = await run(h, web, [irving]);
    expect(result.error).toBeUndefined();
    expect(await result.read("irving-1.dockets.json")).toMatchObject({
      dockets: [{ id: "108", date_terminated: "2023-01-01" }],
    });
  });

  test("logs a docket date that is not a real day when the earliest entry date is used", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(108, 1080)] }),
      entries: { "108": complaintOnly(1080) },
      dockets: { "108": docketAnswer(108, { date_filed: "2023-02-30" }) },
    });
    const result = await run(h, web, [irving]);
    expect(result.lines).toContain(
      'com/courtlistener/www/api: docket 108: its filing date "2023-02-30" is not a real day, so the earliest dated docket entry gives the date.',
    );
  });

  test.each([
    ["no name", {}],
    ["a null name", { name: null }],
  ])(
    "a party with %s is skipped and logged, and the case stays in every file (owner, 2026-12-22)",
    async (_kind, party) => {
      const h = await harness();
      const web = courtListener({
        search: searchFor({
          "Irving Police Department": [hit(108, 1080)],
          "Dallas Police Department": [hit(108, 1080)],
        }),
        entries: {
          "108": complaintOnly(
            1080,
            "Irving Police Department and Dallas Police Department",
          ),
        },
        parties: { "108": page([{ name: "John Smith" }, party]) },
      });
      const result = await run(h, web, [
        irving,
        agency("dallas-1", "Dallas Police Department"),
      ]);
      expect(result.error).toBeUndefined();
      expect(await result.ids("irving-1.dockets.json")).toEqual(["108"]);
      expect(await result.ids("dallas-1.dockets.json")).toEqual(["108"]);
      expect(
        (await result.read("irving-1.dockets.json")).dockets[0].parties,
      ).toEqual(["John Smith"]);
      expect(result.lines).toContain(
        "com/courtlistener/www/api: docket 108: party 2 has a blank name and is left out.",
      );
    },
  );

  test.each([
    [
      "parties 200, a name that is a number",
      { parties: { "108": page([{ name: 5 }]) } },
      "its parties could not be read (party 1 has a name that is not text: 5)",
    ],
    [
      "parties 200, a name that is an object",
      { parties: { "108": page([{ name: { first: "John" } }]) } },
      'its parties could not be read (party 1 has a name that is not text: {"first":"John"})',
    ],
    [
      "dockets 200, a case name that is a number",
      { dockets: { "108": docketAnswer(108, { case_name: 123 }) } },
      /^its docket could not be read \(.*case_name.*\)$/,
    ],
    [
      "dockets 200, a docket number that is a number",
      { dockets: { "108": docketAnswer(108, { docket_number: 5 }) } },
      /^its docket could not be read \(.*docket_number.*\)$/,
    ],
    [
      "dockets 200, a termination date in February that does not exist",
      {
        dockets: {
          "108": docketAnswer(108, { date_terminated: "2023-02-30" }),
        },
      },
      "its docket could not be read (CourtListener's answer for https://www.courtlistener.com/api/rest/v4/dockets/108/ does not have the expected shape (date_terminated: is not a real day).)",
    ],
    [
      "dockets 200, a termination date that is not a real day",
      { dockets: { "108": docketAnswer(108, { date_terminated: "pending" }) } },
      /^its docket could not be read \(.*date_terminated.*\)$/,
    ],
    [
      "dockets 200, a filing date that is a number",
      { dockets: { "108": docketAnswer(108, { date_filed: 5 }) } },
      /^its docket could not be read \(.*date_filed.*\)$/,
    ],
  ] as const)(
    "%s: the case lookup fails, no file is written for the agencies that found it, and the acquire throws naming it",
    async (_kind, world, reason) => {
      const h = await harness();
      const web = courtListener({
        search: searchFor({
          "Irving Police Department": [hit(108, 1080)],
          "Dallas Police Department": [hit(108, 1080)],
          "Edina Police Department": [],
        }),
        entries: {
          "108": complaintOnly(
            1080,
            "Irving Police Department and Dallas Police Department",
          ),
        },
        ...world,
      });
      const result = await run(h, web, [
        irving,
        agency("dallas-1", "Dallas Police Department"),
        agency("edina-1", "Edina Police Department", "MN"),
      ]);
      expect(result.files).toEqual(["edina-1.dockets.json"]);
      const prefix =
        "com/courtlistener/www/api: 1 case lookup(s) failed. Running the acquire again, after any time given below, makes only these:\ndocket 108 (Irving Police Department (irving-1), Dallas Police Department (dallas-1)): ";
      expect(result.error?.startsWith(prefix)).toBe(true);
      const said = result.error!.slice(prefix.length);
      if (typeof reason === "string") expect(said).toBe(reason);
      else expect(said).toMatch(reason);
      // A fresh answer that cannot be read gets no forced request.
      if ("dockets" in world) expect(result.asked("dockets")).toBe(1);
      if ("parties" in world) expect(result.asked("parties")).toBe(1);
    },
  );

  test("a per-case request skipped in an outage writes no file for the agencies whose search returned the case, and the acquire throws", async () => {
    const h = await harness();
    let checks = 0;
    const web = courtListener({
      check: () => (++checks === 1 ? page([]) : { status: 503 }),
      search: searchFor({ "Irving Police Department": [hit(109, 1090)] }),
      parties: { "109": { status: 503 } },
    });
    const result = await run(h, web, [
      irving,
      agency("edina-1", "Edina Police Department", "MN"),
    ]);
    expect(result.files).toEqual(["edina-1.dockets.json"]);
    expect(await result.ids("edina-1.dockets.json")).toEqual([]);
    expect(result.searches).toHaveLength(2);
    expect(result.error).toMatch(
      /^com\/courtlistener\/www\/api: the acquire is not complete\. Run it again to make the skipped calls\.\ndocket 109 \(Irving Police Department \(irving-1\)\): skipped, because CourtListener is down\ncourtlistener: went down at \S+; 1 call\(s\) skipped\. Try again after \S+\.$/,
    );
  });

  test("a refused search writes no file for the agencies sharing it, the other searches run, files already written stay, and the acquire throws", async () => {
    const h = await harness();
    const irvingSearch = searchFor({
      "Irving Police Department": [hit(110, 1100)],
    });
    const web = courtListener({
      search: (q) =>
        q.includes('"Odd Police Department"')
          ? { status: 400 }
          : irvingSearch(q),
    });
    const result = await run(h, web, [
      agency("odd-1", "Odd Police Department"),
      agency("odd-2", "Odd Police Department"),
      irving,
    ]);
    expect(result.files).toEqual(["irving-1.dockets.json"]);
    expect(await result.ids("irving-1.dockets.json")).toEqual(["110"]);
    expect(result.error).toMatch(
      /^com\/courtlistener\/www\/api: 1 search\(es\) gave no answer\. Running the acquire again, after any time given below, makes only these:\nOdd Police Department \(odd-1\), Odd Police Department \(odd-2\): failed \(HTTP 400 for .*\); try again after 2026-11-18T12:00:00\.000Z$/,
    );
  });

  test("a blank party name is left out of the docket with a line naming its place", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(113, 1130)] }),
      parties: {
        "113": page([
          { name: "Irving Police Department" },
          { name: "  " },
          { name: " John Smith " },
        ]),
      },
    });
    const result = await run(h, web, [irving]);
    expect(result.error).toBeUndefined();
    expect(
      (await result.read("irving-1.dockets.json")).dockets[0].parties,
    ).toEqual(["Irving Police Department", "John Smith"]);
    expect(result.lines).toContain(
      "com/courtlistener/www/api: docket 113: party 2 has a blank name and is left out.",
    );
  });

  test("a search with no answer and a skipped per-case call are both named in one error", async () => {
    const h = await harness();
    let checks = 0;
    const irvingSearch = searchFor({
      "Irving Police Department": [hit(109, 1090)],
    });
    const web = courtListener({
      check: () => (++checks === 1 ? page([]) : { status: 503 }),
      search: (q) =>
        q.includes('"Odd Police Department"')
          ? { status: 400 }
          : irvingSearch(q),
      parties: { "109": { status: 503 } },
    });
    const result = await run(h, web, [
      agency("odd-1", "Odd Police Department"),
      irving,
    ]);
    expect(result.files).toEqual([]);
    expect(result.error).toMatch(
      /^com\/courtlistener\/www\/api: 1 search\(es\) gave no answer, and calls were skipped\. Running the acquire again, after any time given below, makes these and the skipped calls:\nOdd Police Department \(odd-1\): failed \(HTTP 400 for .*\); try again after 2026-11-18T12:00:00\.000Z\ndocket 109 \(Irving Police Department \(irving-1\)\): skipped, because CourtListener is down\ncourtlistener: went down at \S+; 1 call\(s\) skipped\. Try again after \S+\.$/,
    );
  });

  test("a search answer of 200 that is not JSON, saved by an earlier acquire, gets one forced search, and a good answer is used", async () => {
    const h = await harness();
    await run(
      h,
      courtListener({ search: () => ({ status: 200, body: "not json" }) }),
      [irving],
    );
    const later = await run(
      h,
      courtListener({
        search: searchFor({ "Irving Police Department": [hit(126, 1260)] }),
      }),
      [irving],
      { deps: h.nextCommand() },
    );
    expect(later.searches).toHaveLength(1);
    expect(later.error).toBeUndefined();
    expect(await later.ids("irving-1.dockets.json")).toEqual(["126"]);
  });

  test("searches skipped because CourtListener is down write no file and fail the acquire at its end with a time to try again", async () => {
    const h = await harness();
    let checks = 0;
    const web = courtListener({
      check: () => (++checks === 1 ? page([]) : { status: 503 }),
      search: () => ({ status: 503 }),
    });
    const result = await run(h, web, [
      agency("odd-1", "Odd Police Department"),
      irving,
    ]);
    expect(result.files).toEqual([]);
    expect(result.error).toBe(
      "com/courtlistener/www/api: 2 search(es) gave no answer, and calls were skipped. Running the acquire again, after any time given below, makes these and the skipped calls:\nOdd Police Department (odd-1): skipped, because CourtListener is down; try again after 2026-11-17T13:00:00.000Z\nIrving Police Department (irving-1): skipped, because CourtListener is down; try again after 2026-11-17T13:00:00.000Z\ncourtlistener: went down at 2026-11-17T12:00:00.000Z; 2 call(s) skipped. Try again after 2026-11-17T13:00:00.000Z.",
    );
  });

  test("a fresh search answer of 200 that is not a page fails that search only, with no forced request (owner, 2026-12-21) and no time to try again (ruling A, 2026-12-20)", async () => {
    const h = await harness();
    const irvingSearch = searchFor({ "Irving Police Department": [] });
    const web = courtListener({
      search: (q) =>
        q.includes('"Odd Police Department"')
          ? { status: 200, body: '{"results":"x"}' }
          : irvingSearch(q),
    });
    const result = await run(h, web, [
      agency("odd-1", "Odd Police Department"),
      irving,
    ]);
    expect(result.searches).toHaveLength(2);
    expect(result.files).toEqual(["irving-1.dockets.json"]);
    expect(result.error).toMatch(
      /^com\/courtlistener\/www\/api: 1 search\(es\) could not be read\. Running the acquire again, after any time given below, makes only these:\nOdd Police Department \(odd-1\): CourtListener's answer for \S+ does not have the expected shape\.$/,
    );
  });

  const API_ROOT = "https://www.courtlistener.com/api/rest/v4/";
  const escaped = (text: string) =>
    text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  describe.each([
    // A next link off the API: refused before it is asked for.
    ["leaves the API", () => "https://example.org/next/", 1],
    // A next link to the page that gave it: asked for once, then refused.
    ["repeats", (path: string) => `${API_ROOT}${path}`, 2],
  ] as const)(
    "a next link that %s cannot be read",
    (_kind, link, partiesAsked) => {
      const bad = (path: string, results: unknown[] = []) => ({
        status: 200,
        body: JSON.stringify({ results, next: link(path) }),
      });
      const searchPath = "search/?cursor=2";
      const badSearch = () => bad(searchPath);

      test("a fresh search answer fails that search with no forced request and no time to try again (ruling A, 2026-12-20)", async () => {
        const h = await harness();
        const result = await run(h, courtListener({ search: badSearch }), [
          irving,
        ]);
        expect(result.files).toEqual([]);
        expect(result.error).toMatch(
          new RegExp(
            `could not be read\\. [^\\n]*\\nIrving Police Department \\(irving-1\\): CourtListener gave an unusable next page for \\S+: ${escaped(link(searchPath))}$`,
          ),
        );
      });

      test("a saved search answer gets one forced search, and a good answer is used (owner, 2026-12-21)", async () => {
        const h = await harness();
        await run(h, courtListener({ search: badSearch }), [irving]);
        const later = await run(
          h,
          courtListener({
            search: searchFor({ "Irving Police Department": [hit(127, 1270)] }),
          }),
          [irving],
          { deps: h.nextCommand() },
        );
        expect(later.searches).toHaveLength(1);
        expect(later.error).toBeUndefined();
        expect(await later.ids("irving-1.dockets.json")).toEqual(["127"]);
      });

      test("a fresh parties answer fails the case with no forced request and no time to try again (ruling A, 2026-12-20)", async () => {
        const h = await harness();
        const path = "parties/?docket=128&cursor=2";
        const result = await run(
          h,
          courtListener({
            search: searchFor({ "Irving Police Department": [hit(128, 1280)] }),
            parties: { "128": bad(path, [{ name: "John Smith" }]) },
          }),
          [irving],
        );
        expect(result.asked("parties")).toBe(partiesAsked);
        expect(result.files).toEqual([]);
        expect(result.error).toMatch(
          new RegExp(
            `\\ndocket 128 \\(Irving Police Department \\(irving-1\\)\\): its parties could not be read \\(CourtListener gave an unusable next page for \\S+: ${escaped(link(path))}\\)$`,
          ),
        );
      });

      test("a saved parties answer gets one forced request, and a good answer is used (owner, 2026-12-21)", async () => {
        const h = await harness();
        const search = searchFor({
          "Irving Police Department": [hit(129, 1290)],
        });
        await run(
          h,
          courtListener({
            search,
            parties: { "129": bad("parties/?docket=129&cursor=2") },
          }),
          [irving],
        );
        const later = await run(h, courtListener({ search }), [irving], {
          deps: h.nextCommand(),
        });
        expect(later.asked("parties")).toBe(1);
        expect(later.error).toBeUndefined();
        expect(await later.ids("irving-1.dockets.json")).toEqual(["129"]);
      });
    },
  );

  test("a search result with no document ID fails that search, naming every agency of the search and the result (owner, 2026-12-21)", async () => {
    const h = await harness();
    const web = courtListener({
      search: () => page([{ ...hit(112, 1120), id: null }]),
    });
    const result = await run(h, web, [
      agency("polk-1", "Polk County Sheriff's Office"),
      agency("polk-2", "Polk County Sheriff's Office"),
    ]);
    expect(result.error).toBe(
      'com/courtlistener/www/api: 1 search(es) could not be read. Running the acquire again, after any time given below, makes only these:\nPolk County Sheriff\'s Office (polk-1), Polk County Sheriff\'s Office (polk-2): search result {"docket_id":112,"id":null} has no document ID',
    );
    expect(result.files).toEqual([]);
    // A fresh answer gets no forced request (owner, 2026-12-21).
    expect(result.searches).toHaveLength(1);
  });

  test("a search result with no docket ID fails only that search: the other searches still write their files", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({
        "Irving Police Department": [{ ...hit(111, 1110), docket_id: null }],
        "Polk County Sheriff's Office": [hit(401, 4010)],
      }),
    });
    const result = await run(h, web, [
      irving,
      agency("polk-1", "Polk County Sheriff's Office"),
    ]);
    expect(result.error).toBe(
      'com/courtlistener/www/api: 1 search(es) could not be read. Running the acquire again, after any time given below, makes only these:\nIrving Police Department (irving-1): search result {"docket_id":null,"id":1110} has no docket ID',
    );
    expect(result.files).toEqual(["polk-1.dockets.json"]);
    // One search for each group: a fresh answer gets no forced request
    // (owner, 2026-12-21).
    expect(result.searches).toHaveLength(2);
  });

  test("a search is asked again only after 120 days", async () => {
    const h = await harness();
    const first = courtListener({
      search: searchFor({ "Irving Police Department": [hit(401, 4010)] }),
    });
    await run(h, first, [irving]);

    h.advance(119 * DAY_MS);
    const within = courtListener({});
    const cached = await run(h, within, [irving], { deps: h.nextCommand() });
    expect(within.calls).toEqual([]);
    expect(await cached.ids("irving-1.dockets.json")).toEqual(["401"]);

    h.advance(2 * DAY_MS);
    const after = courtListener({
      search: searchFor({ "Irving Police Department": [hit(402, 4020)] }),
    });
    const refreshed = await run(h, after, [irving], { deps: h.nextCommand() });
    expect(refreshed.searches).toHaveLength(1);
    expect(await refreshed.ids("irving-1.dockets.json")).toEqual(["402"]);
  });
});

describe("the case's date", () => {
  async function dated(
    docketDate: unknown,
    entries: ReturnType<typeof entry>[],
    earliestStart = "2022-01-01",
  ) {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(201, 2010)] }),
      entries: { "201": page(entries) },
      dockets: { "201": docketAnswer(201, { date_filed: docketDate }) },
    });
    const result = await run(h, web, [{ ...irving, earliestStart }]);
    const file = await result.read("irving-1.dockets.json");
    return {
      result,
      dates: file.dockets.map((d: { date_filed: string }) => d.date_filed),
    };
  }
  const complaint = (date: string | null) =>
    entry(1, "COMPLAINT", [document(2010)], date);

  test("a docket with no valid date_filed whose earliest dated entry is after the agency's date is saved with that date", async () => {
    for (const docketDate of [null, "", "2023-02-30"]) {
      const { dates } = await dated(docketDate, [
        complaint("2023-06-01"),
        entry(2, "ANSWER", [document(2011)], "2023-05-01"),
      ]);
      expect(dates).toEqual(["2023-05-01"]);
    }
  });

  test("a docket with no valid date_filed whose earliest dated entry is before the agency's date is left out", async () => {
    const { dates } = await dated(null, [complaint("2019-06-01")]);
    expect(dates).toEqual([]);
  });

  test("an entry 1 with no date, an entry later than a higher-numbered one, and an unreadable date are skipped", async () => {
    const { dates } = await dated(null, [
      complaint(null),
      entry(2, "ORDER", [document(2012)], "soon"),
      entry(3, "ORDER", [document(2013)], "2023-02-30"),
      entry(4, "ORDER", [document(2014)], "2023-09-01"),
      entry(5, "ORDER", [document(2015)], "2023-07-01"),
    ]);
    expect(dates).toEqual(["2023-07-01"]);
  });

  test("a case with no date anywhere is left out and logged as no-date", async () => {
    const { result, dates } = await dated(null, [complaint(null)]);
    expect(dates).toEqual([]);
    expect(result.lines).toContain(
      "com/courtlistener/www/api: docket 201 left out: no-date.",
    );
  });

  test("a case whose docket date is not a real day and no entry has a date is left out, naming the date", async () => {
    const { result, dates } = await dated("2023-02-30", [complaint(null)]);
    expect(dates).toEqual([]);
    expect(result.lines).toContain(
      'com/courtlistener/www/api: docket 201 left out: no-date (its filing date "2023-02-30" is not a real day, and no docket entry has a date).',
    );
  });

  test("saves the docket's address, court and docket number without surrounding spaces", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(108, 1080)] }),
      entries: { "108": complaintOnly(1080) },
      dockets: {
        "108": docketAnswer(108, {
          absolute_url: " /docket/108/doe-v-agency/ ",
          court_id: " txnd ",
          docket_number: " 3:23-cv-108 ",
        }),
      },
    });
    const result = await run(h, web, [irving]);
    expect(await result.read("irving-1.dockets.json")).toMatchObject({
      dockets: [
        {
          absolute_url: "/docket/108/doe-v-agency/",
          court: "txnd",
          docket_number: "3:23-cv-108",
        },
      ],
    });
  });

  test("a case dated by its earliest dated entry gives a CivilCase with that filed_date", async () => {
    const { result } = await dated(null, [complaint("2023-06-01")]);
    expect(await transformed(result.sourceDir)).toMatchObject([
      { filed_date: "2023-06-01" },
    ]);
  });
});

describe("a name inside another agency's name does not count", () => {
  async function check(
    text: string,
    agencies: AcquireAgencyRecord[],
    others: Record<string, AcquireAgencyNames[]>,
  ) {
    const h = await harness();
    const web = courtListener({
      search: () => page([hit(301, 3010)]),
      entries: { "301": complaintOnly(3010, text) },
    });
    const result = await run(h, web, agencies, { others });
    return {
      result,
      kept: async (agencyId: string) =>
        (await result.ids(`${agencyId}.dockets.json`)).length === 1,
    };
  }
  const houston = agency("hpd", "Houston Police Department");
  const southHouston = agency("shpd", "South Houston Police Department");
  const names = (name: string, alternateNames: string[] = []) => ({
    name,
    alternateNames,
  });
  const houstons = {
    hpd: [names("South Houston Police Department")],
    shpd: [names("Houston Police Department")],
  };

  test("a complaint that names South Houston Police Department only is not saved for Houston Police Department", async () => {
    const { kept, result } = await check(
      "Plaintiff sues the South Houston Police Department.",
      [houston, southHouston],
      houstons,
    );
    expect(await kept("hpd")).toBe(false);
    expect(await kept("shpd")).toBe(true);
    expect(result.lines).toContain(
      "com/courtlistener/www/api: docket 301 left out of Houston Police Department (hpd): its complaint names the agency only inside another agency's name.",
    );
  });

  test("a complaint that names both is saved for both", async () => {
    const { kept } = await check(
      "Officers of the South Houston Police Department and of the Houston Police Department.",
      [houston, southHouston],
      houstons,
    );
    expect(await kept("hpd")).toBe(true);
    expect(await kept("shpd")).toBe(true);
  });

  test("another agency's alternate name South Irving PD keeps the case from Irving Police Department", async () => {
    const { kept } = await check("Plaintiff sues South Irving PD.", [irving], {
      "irving-1": [names("South Irving Marshal", ["South Irving PD"])],
    });
    expect(await kept("irving-1")).toBe(false);
  });

  test("a complaint that names the agency by a short form of its stored name is saved", async () => {
    // South Irving PD contains the short form, so the text is checked.
    const { kept } = await check("Plaintiff sues the Irving PD.", [irving], {
      "irving-1": [names("South Irving Marshal", ["South Irving PD"])],
    });
    expect(await kept("irving-1")).toBe(true);
  });

  test("a complaint that names the agency by its alternate name is saved", async () => {
    const { kept } = await check(
      "Plaintiff sues PCSO.",
      [
        agency("polk-1", "Polk County Sheriffs Office", "FL", {
          alternateNames: ["PCSO"],
        }),
      ],
      // North PCSO contains the alternate name, so the text is checked.
      { "polk-1": [names("North Polk Marshal", ["North PCSO"])] },
    );
    expect(await kept("polk-1")).toBe(true);
  });

  test("two agencies with the same stored name both keep the case", async () => {
    const { kept } = await check(
      "Plaintiff sues the Polk County Sheriff's Office.",
      [
        agency("polk-a", "Polk County Sheriff's Office"),
        agency("polk-b", "Polk County Sheriff's Office"),
      ],
      {
        "polk-a": [names("Polk County Sheriff's Office")],
        "polk-b": [names("Polk County Sheriff's Office")],
      },
    );
    expect(await kept("polk-a")).toBe(true);
    expect(await kept("polk-b")).toBe(true);
  });

  test("a name broken by a line break is found", async () => {
    const { kept } = await check(
      "Plaintiff sues the Houston\nPolice   Department.",
      [houston],
      houstons,
    );
    expect(await kept("hpd")).toBe(true);
  });

  test("a phrase found only inside a longer word is not found, and the case is left out and logged", async () => {
    const { kept, result } = await check(
      "Plaintiff sues the Houston PDX unit.",
      [houston],
      houstons,
    );
    expect(await kept("hpd")).toBe(false);
    expect(result.lines).toContain(
      "com/courtlistener/www/api: docket 301 left out of Houston Police Department (hpd): no searched name is found in its complaint's text.",
    );
  });

  test("a phrase not found at all leaves the case out", async () => {
    const { kept } = await check(
      "Plaintiff sues the Hous-\nton Police Department.",
      [houston],
      houstons,
    );
    expect(await kept("hpd")).toBe(false);
  });

  test("another agency's stored Sheriff's name found as Sheriffs does not count", async () => {
    const { kept } = await check(
      "Plaintiff sues the East Polk County Sheriffs Office.",
      [agency("polk", "Polk County Sheriff's Office")],
      { polk: [names("East Polk County Sheriff's Office")] },
    );
    expect(await kept("polk")).toBe(false);
  });

  test("a double quotation mark in the text is compared as a space", async () => {
    const { kept } = await check(
      'Plaintiff sues the Houston "Police" Department.',
      [houston],
      houstons,
    );
    expect(await kept("hpd")).toBe(true);
  });

  test("an agency whose names are in no other agency's name is not checked", async () => {
    const { kept } = await check("A text that names nobody.", [irving], {
      "irving-1": [names("Dallas Police Department")],
    });
    expect(await kept("irving-1")).toBe(true);
  });
});

describe("findCase", () => {
  async function found(keepText: boolean) {
    const h = await harness();
    const client = createCourtListenerClient({
      ...h.deps,
      fetch: courtListener({}).fetch,
      readToken: () => "fixture-token",
      maxRetries: 0,
      requestIntervalMs: 0,
    });
    return findCase(client, "501", new Set([5010]), keepText);
  }

  test("keeps the complaint's text only when asked, else only its document ID", async () => {
    expect(await found(true)).toMatchObject({
      kind: "found",
      complaint: { id: 5010, text: IRVING_TEXT },
    });
    const without = await found(false);
    expect(without).toMatchObject({ kind: "found", complaint: { id: 5010 } });
    expect(without.kind === "found" && "text" in without.complaint).toBe(false);
    expect(without.kind === "found" && without.docket.complaint).toEqual({
      document_number: "5010",
      absolute_url: "/docket/doc/5010/",
    });
  });
});

describe("a broken saved CourtListener parties or search answer gets one forced request; a broken fresh one gets none (owner, 2026-12-21)", () => {
  const good = page([
    { name: "Irving Police Department" },
    { name: "John Smith" },
  ]);
  const bad = page([{ name: 5 }]);
  const unreadParties =
    "com/courtlistener/www/api: 1 case lookup(s) failed. Running the acquire again, after any time given below, makes only these:\ndocket 120 (Irving Police Department (irving-1)): its parties could not be read (party 1 has a name that is not text: 5)";

  test("parties: a broken fresh answer fails the case with no forced request and no time to try again", async () => {
    const h = await harness();
    const web = courtListener({
      search: searchFor({ "Irving Police Department": [hit(120, 1200)] }),
      parties: { "120": [bad, good] },
    });
    const result = await run(h, web, [irving]);
    expect(result.asked("parties")).toBe(1);
    expect(result.files).toEqual([]);
    expect(result.error).toBe(unreadParties);
  });

  test("parties: a broken saved answer gets one forced request; a good fresh answer lets the case go on", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(120, 1200)] });
    await run(h, courtListener({ search, parties: { "120": [bad] } }), [
      irving,
    ]);
    const web = courtListener({ search, parties: { "120": [good] } });
    const later = await run(h, web, [irving], { deps: h.nextCommand() });
    expect(later.asked("parties")).toBe(1);
    expect(later.error).toBeUndefined();
    expect(await later.ids("irving-1.dockets.json")).toEqual(["120"]);
  });

  test("parties: a saved answer of the wrong shape and a broken fresh answer fail the case, naming it, with one forced request and no time to try again", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(120, 1200)] });
    await run(h, courtListener({ search }), [irving]);
    const request = docketPartiesRequest("120");
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    await h.deps.cache.appendOutcome(request, {
      ...saved!,
      response: { results: "x" },
    });
    const web = courtListener({ search, parties: { "120": [bad] } });
    const later = await run(h, web, [irving], { deps: h.nextCommand() });
    expect(later.asked("parties")).toBe(1);
    expect(later.files).toEqual([]);
    expect(later.error).toBe(unreadParties);
  });

  test("parties: a saved file that is not JSON is asked for again once, and a good fresh answer is used (owner, 2026-12-21)", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(122, 1220)] });
    await run(h, courtListener({ search }), [irving]);
    const request = docketPartiesRequest("122");
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    const bytes = await h.deps.cache.writeBinaryFile({
      bytes: Buffer.from("not json"),
      contentType: "application/json",
      extension: "json",
      origin: {
        kind: "download",
        url: request.url,
        retrievedAt: "2026-11-17T12:00:00.000Z",
        httpStatus: 200,
      },
    });
    const { response: _response, ...rest } = saved!;
    await h.deps.cache.appendOutcome(request, {
      ...rest,
      file: bytes.envelope.spec.sha256,
    });
    const later = await run(h, courtListener({ search }), [irving], {
      deps: h.nextCommand(),
    });
    expect(later.asked("parties")).toBe(1);
    expect(later.error).toBeUndefined();
    expect(await later.ids("irving-1.dockets.json")).toEqual(["122"]);
  });

  test("parties: a saved answer of the wrong shape is asked for again once, and a good fresh answer is used", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(121, 1210)] });
    await run(h, courtListener({ search }), [irving]);
    const request = docketPartiesRequest("121");
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    await h.deps.cache.appendOutcome(request, {
      ...saved!,
      response: { results: "x" },
    });
    const result = await run(h, courtListener({ search }), [irving], {
      deps: h.nextCommand(),
    });
    expect(result.asked("parties")).toBe(1);
    expect(result.error).toBeUndefined();
    expect(await result.ids("irving-1.dockets.json")).toEqual(["121"]);
  });

  test("search: a broken fresh answer fails the search with no forced request", async () => {
    const h = await harness();
    let n = 0;
    const web = courtListener({
      search: () =>
        (n += 1) === 1
          ? page([{ ...hit(122, 1220), docket_id: null }])
          : page([hit(122, 1220)]),
    });
    const result = await run(h, web, [irving]);
    expect(result.searches).toHaveLength(1);
    expect(result.files).toEqual([]);
    expect(result.error).toBe(
      'com/courtlistener/www/api: 1 search(es) could not be read. Running the acquire again, after any time given below, makes only these:\nIrving Police Department (irving-1): search result {"docket_id":null,"id":1220} has no docket ID',
    );
  });

  test("search: a saved answer of the wrong shape is asked for again once", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(123, 1230)] });
    const first = courtListener({ search });
    await run(h, first, [irving]);
    const url = first.calls.find((call) => call.url.includes("/search/"))!.url;
    const request = { service: "courtlistener", operation: "search", url };
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    await h.deps.cache.appendOutcome(request, {
      ...saved!,
      response: { results: "x" },
    });
    const result = await run(h, courtListener({ search }), [irving], {
      deps: h.nextCommand(),
    });
    expect(result.searches).toHaveLength(1);
    expect(result.error).toBeUndefined();
    expect(await result.ids("irving-1.dockets.json")).toEqual(["123"]);
  });

  // The saved search answer of Irving, replaced by `response`.
  async function breakSavedSearch(
    h: Awaited<ReturnType<typeof harness>>,
    first: ReturnType<typeof courtListener>,
    response: unknown,
  ) {
    const url = first.calls.find(
      (call) =>
        call.url.includes("/search/") &&
        decodeURIComponent(call.url).includes("Irving"),
    )!.url;
    const request = { service: "courtlistener", operation: "search", url };
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    await h.deps.cache.appendOutcome(request, { ...saved!, response });
  }

  test("search: a saved answer with a hit that has no docket ID gets one forced request, and the fresh answer is used", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(124, 1240)] });
    const first = courtListener({ search });
    await run(h, first, [irving]);
    await breakSavedSearch(h, first, {
      results: [{ ...hit(124, 1240), docket_id: null }],
    });
    const result = await run(h, courtListener({ search }), [irving], {
      deps: h.nextCommand(),
    });
    expect(result.searches).toHaveLength(1);
    expect(result.error).toBeUndefined();
    expect(await result.ids("irving-1.dockets.json")).toEqual(["124"]);
  });

  test("search: a saved answer with a hit that has no document ID gets one forced request, and the fresh answer is used", async () => {
    const h = await harness();
    const search = searchFor({ "Irving Police Department": [hit(126, 1260)] });
    const first = courtListener({ search });
    await run(h, first, [irving]);
    await breakSavedSearch(h, first, {
      results: [{ ...hit(126, 1260), id: null }],
    });
    const result = await run(h, courtListener({ search }), [irving], {
      deps: h.nextCommand(),
    });
    expect(result.searches).toHaveLength(1);
    expect(result.error).toBeUndefined();
    expect(await result.ids("irving-1.dockets.json")).toEqual(["126"]);
  });

  test("search: a broken saved answer and a broken forced answer fail that search only, naming its agencies and the hit", async () => {
    const h = await harness();
    const dallas = agency("dallas-1", "Dallas Police Department");
    const first = courtListener({
      search: searchFor({
        "Irving Police Department": [hit(125, 1250)],
        "Dallas Police Department": [],
      }),
    });
    await run(h, first, [irving, dallas]);
    await breakSavedSearch(h, first, { results: "x" });
    const later = courtListener({
      search: searchFor({
        "Irving Police Department": [{ ...hit(125, 1250), docket_id: null }],
        "Dallas Police Department": [],
      }),
    });
    const result = await run(h, later, [irving, dallas], {
      deps: h.nextCommand(),
    });
    // Irving's forced search only: Dallas's saved answer stands.
    expect(result.searches).toHaveLength(1);
    expect(result.files).toEqual(["dallas-1.dockets.json"]);
    expect(result.error).toBe(
      'com/courtlistener/www/api: 1 search(es) could not be read. Running the acquire again, after any time given below, makes only these:\nIrving Police Department (irving-1): search result {"docket_id":null,"id":1250} has no docket ID',
    );
  });
});
