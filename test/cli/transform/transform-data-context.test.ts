import { textKey } from "../../../src/shared/names/text-marks.js";
import { createHash } from "node:crypto";
import { describe, it, expect, onTestFinished } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { transform as submissionsTransform } from "../../../sources/org/policeconduct/submissions/transform.js";
import { createTransformDataContext as createContext } from "../../../src/cli/transform/personnel-resolver.js";
import type {
  PersonNameReader,
  PersonNames,
} from "../../../src/shared/names/person-name-reader.js";
import type { DatabaseClient } from "../../../src/cli/database/index.js";
import type { SourceNameToCanonicalIdLedger } from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import type { SavedMatchCache } from "../../../src/cli/transform/personnel-resolver.js";
import type { PersonnelQuery } from "../../../src/cli/transform/source-transform.js";
import {
  CallResult,
  callRequestFingerprint,
  type CallResultEnvelope,
} from "../../../src/shared/io/CallResult.js";

// A fake agency table keyed by the NORMALIZED name the resolver queries with
// (lowercase, non-alphanumeric runs collapsed to a single space). Independent of
// the resolver: the test states the normalized key itself, so a normalization bug
// changes the query param and misses these rows.
function clientReturning(
  rowsByNormalizedName: Record<string, Array<{ id: string }>>,
): { client: DatabaseClient; params: unknown[][] } {
  const params: unknown[][] = [];
  const client = {
    query: async (_sql: string, values: unknown[]) => {
      params.push(values);
      const names = values[0] as string[];
      return {
        rows: names.flatMap((name) => rowsByNormalizedName[name] ?? []),
      };
    },
  } as unknown as DatabaseClient;
  return { client, params };
}

function fakeLedger(): SourceNameToCanonicalIdLedger {
  return {
    sourceIdFor: async (
      _namespace: string,
      _kind: string,
      canonicalId: string,
    ) => `src:${canonicalId}`,
    read: async () => undefined,
  } as unknown as SourceNameToCanonicalIdLedger;
}

// An in-memory cache of call results, by the fingerprint of the request.
function memoryCache() {
  const envelopes = new Map<string, CallResultEnvelope>();
  const cache: SavedMatchCache = {
    readCallResult: async (request) =>
      envelopes.get(callRequestFingerprint(request)),
    appendOutcome: async (request, outcome) => {
      const name = callRequestFingerprint(request);
      const existing = envelopes.get(name);
      const envelope = CallResult.new({
        metadata: { name, namespace: "org/policeconduct/submissions" },
        spec: {
          request: existing?.spec.request ?? request,
          outcomes: [...(existing?.spec.outcomes ?? []), outcome],
        },
      });
      envelopes.set(name, envelope);
      return envelope;
    },
  };
  return { cache, envelopes };
}

const createTransformDataContext = (
  client: DatabaseClient,
  ledger: SourceNameToCanonicalIdLedger,
  namespace: string,
  readNames: PersonNameReader = async () => [],
  lines: string[] = [],
  cache: SavedMatchCache = memoryCache().cache,
) =>
  createContext({
    client,
    ledger,
    namespace,
    readNames,
    logger: { info: (line) => lines.push(line) },
    cache,
    commandId: "transform-1",
    intakeVersion: () => "test",
    now: () => new Date("2026-12-20T00:00:00Z"),
  });

// Logged by every call, as decision 20 says, even when the count is 0.
const NONE_NOT_REACHED =
  "org.subs: 0 text(s) not asked because AI was not reached.";

describe("createTransformDataContext.agencyOfPersonnel (owner, 2026-12-22)", () => {
  // Reads only: a lookup that would write a ledger record fails the test.
  const ledger = (
    known: Record<string, string>,
    names: Record<string, string> = {},
  ) =>
    ({
      read: async (_namespace: string, kind: string, sourceId: string) =>
        kind === "AgencyPersonnel" ? known[sourceId] : undefined,
      readSourceName: async (_namespace: string, kind: string, id: string) =>
        names[`${kind}:${id}`],
      sourceIdFor: async () => {
        throw new Error("the lookup wrote to the ledger");
      },
      findOrCreate: async () => {
        throw new Error("the lookup wrote to the ledger");
      },
    }) as unknown as SourceNameToCanonicalIdLedger;
  const client = (rows: { agency_id: string }[]) => {
    const asked: unknown[][] = [];
    return {
      asked,
      client: {
        query: async (sql: string, values: unknown[]) => {
          asked.push([sql.replace(/\s+/g, " ").trim(), values]);
          return { rows };
        },
      } as unknown as DatabaseClient,
    };
  };

  it("gives the source's own ID of the agency of an agency_personnel row", async () => {
    const db = client([{ agency_id: "17" }]);
    const data = createTransformDataContext(
      db.client,
      ledger({ "src-ap": "42" }, { "Agency:17": "src-agency" }),
      "org.psv",
    );
    expect(await data.agencyOfPersonnel!("src-ap")).toBe("src-agency");
    expect(db.asked).toEqual([
      [
        "select agency_id::text as agency_id from agency_personnel where id = $1",
        ["42"],
      ],
    ]);
  });

  it("throws, writing nothing, for an agency the source has no ID for", async () => {
    const data = createTransformDataContext(
      client([{ agency_id: "17" }]).client,
      ledger({ "src-ap": "42" }),
      "org.psv",
    );
    await expect(data.agencyOfPersonnel!("src-ap")).rejects.toThrow(
      "agency 17 of agency_personnel row 42 has no source ID in org.psv.",
    );
  });

  it("throws for a source ID with no agency_personnel row in the ledger", async () => {
    const data = createTransformDataContext(
      client([]).client,
      ledger({}),
      "org.psv",
    );
    await expect(data.agencyOfPersonnel!("src-ap")).rejects.toThrow(
      "AgencyPersonnel source id src-ap resolves to no canonical agency_personnel row in org.psv (ADR 0023).",
    );
  });

  it("throws for an agency_personnel row that is not in the database", async () => {
    const data = createTransformDataContext(
      client([]).client,
      ledger({ "src-ap": "42" }),
      "org.psv",
    );
    await expect(data.agencyOfPersonnel!("src-ap")).rejects.toThrow(
      "agency_personnel row 42 (source id src-ap in org.psv) is not in the database.",
    );
  });
});

describe("createTransformDataContext.personOfPersonnel (owner, 2026-12-22)", () => {
  // Reads only: a lookup that would write a ledger record fails the test.
  const ledger = (
    known: Record<string, string>,
    names: Record<string, string> = {},
  ) =>
    ({
      read: async (_namespace: string, kind: string, sourceId: string) =>
        kind === "AgencyPersonnel" ? known[sourceId] : undefined,
      readSourceName: async (_namespace: string, kind: string, id: string) =>
        names[`${kind}:${id}`],
      sourceIdFor: async () => {
        throw new Error("the lookup wrote to the ledger");
      },
      findOrCreate: async () => {
        throw new Error("the lookup wrote to the ledger");
      },
    }) as unknown as SourceNameToCanonicalIdLedger;
  const client = (rows: { personnel_id: string }[]) => {
    const asked: unknown[][] = [];
    return {
      asked,
      client: {
        query: async (sql: string, values: unknown[]) => {
          asked.push([sql.replace(/\s+/g, " ").trim(), values]);
          return { rows };
        },
      } as unknown as DatabaseClient,
    };
  };

  it("gives an opaque value for the person of an agency_personnel row, never the canonical ID, writing nothing to the ledger", async () => {
    const db = client([{ personnel_id: "person-canonical-9" }]);
    const data = createTransformDataContext(
      db.client,
      ledger({ "src-ap": "42", "src-ap2": "43" }),
      "org.subs",
    );
    const person = await data.personOfPersonnel!("src-ap");
    expect(person).not.toContain("person-canonical-9");
    expect(person).toMatch(/^[0-9a-f]{64}$/);
    // Two rows of one person give the same value.
    expect(await data.personOfPersonnel!("src-ap2")).toBe(person);
    db.asked.splice(1);
    expect(db.asked).toEqual([
      [
        "select personnel_id::text as personnel_id from agency_personnel where id = $1",
        ["42"],
      ],
    ]);
  });

  it("throws for an agency_personnel row that is not in the database", async () => {
    const data = createTransformDataContext(
      client([]).client,
      ledger({ "src-ap": "42" }),
      "org.subs",
    );
    await expect(data.personOfPersonnel!("src-ap")).rejects.toThrow(
      "agency_personnel row 42 (source id src-ap in org.subs) is not in the database.",
    );
  });
});

describe("createTransformDataContext.resolveAgency", () => {
  it("resolves a unique match to a minted source id, normalizing the name", async () => {
    const { client, params } = clientReturning({
      "palestine police department": [{ id: "agency-7" }],
      "example county sheriff s office": [{ id: "agency-8" }],
    });
    const data = createTransformDataContext(client, fakeLedger(), "org.subs");

    const result = await data.resolveAgency!({
      agencyName: "  Palestine  Police Dept. ",
    });

    expect(params[0][0]).toEqual([
      "palestine police department",
      "palestine police dept",
    ]);
    expect(result).toEqual({ agencyId: "src:agency-7" });
    expect(
      await data.resolveAgency!({ agencyName: "Example Co. Sheriff's Office" }),
    ).toEqual({ agencyId: "src:agency-8" });

    const exact = await data.resolveAgency!({
      agencyName: "Palestine Police Department",
    });
    expect(exact).toEqual({ agencyId: "src:agency-7" });
  });

  it("asks only for agencies in the state it is given", async () => {
    const { client, params } = clientReturning({});
    const data = createTransformDataContext(client, fakeLedger(), "org.subs");
    await data.resolveAgency!({
      agencyName: "Houston Police Department",
      state: "TX",
    });
    await data.resolveAgency!({ agencyName: "Houston Police Department" });
    expect(params).toEqual([
      [["houston police department"], "TX"],
      [["houston police department"], null],
    ]);
  });

  it.each([
    [
      "Sanger Independent School District Police Department",
      "sanger independent school district police department",
      "sanger isd police department",
    ],
    [
      "Harris County Constable Precinct 7",
      "harris county constable precinct 7",
      "harris county constable precinct 7",
    ],
    [
      "Kaufman County Constable Precinct No. 2's Office",
      "kaufman county constable precinct no 2 s office",
      "kaufman county constable precinct 2",
    ],
    [
      "Hutchinson County Precinct 1 Constable's Office",
      "hutchinson county precinct 1 constable s office",
      "hutchinson county constable precinct 1",
    ],
  ])(
    "looks for %s as written and in the stored word order",
    async (agencyName, full, stored) => {
      const { client, params } = clientReturning({});
      const data = createTransformDataContext(client, fakeLedger(), "org.subs");
      await data.resolveAgency!({ agencyName });
      expect(params[0][0]).toEqual([...new Set([full, stored])]);
    },
  );

  it("matches a source's abbreviated name to the stored expanded name", async () => {
    const { client, params } = clientReturning({
      "harris county constable precinct 4": [{ id: "agency-4" }],
    });
    const data = createTransformDataContext(client, fakeLedger(), "org.subs");
    expect(
      await data.resolveAgency!({ agencyName: "Harris Co. Const. PCT. 4" }),
    ).toEqual({ agencyId: "src:agency-4" });
    // The source's own spelling is sent too, for alternate names.
    expect(params[0][0]).toEqual([
      "harris county constable precinct 4",
      "harris co const pct 4",
    ]);
  });

  it("matches an agency stored with either spelling", async () => {
    const { client } = clientReturning({
      "krum independent school district police department": [{ id: "full" }],
      "sanger isd police department": [{ id: "short" }],
    });
    const data = createTransformDataContext(client, fakeLedger(), "org.subs");
    expect(
      await data.resolveAgency!({
        agencyName: "Krum Independent School District Police Department",
      }),
    ).toEqual({ agencyId: "src:full" });
    expect(
      await data.resolveAgency!({
        agencyName: "Sanger Independent School District Police Department",
      }),
    ).toEqual({ agencyId: "src:short" });
  });

  it("returns null when the name matches no agency or more than one", async () => {
    const { client } = clientReturning({
      "duplicate pd": [{ id: "a" }, { id: "b" }],
    });
    const data = createTransformDataContext(client, fakeLedger(), "org.subs");

    expect(await data.resolveAgency!({ agencyName: "Nowhere PD" })).toBeNull();
    expect(
      await data.resolveAgency!({ agencyName: "Duplicate PD" }),
    ).toBeNull();
    // Too short to match anything.
    expect(await data.resolveAgency!({ agencyName: "PD" })).toBeNull();
  });
});

describe("createTransformDataContext.resolvePersonnel", () => {
  // "First|Middle|Last|Suffix"
  const agencyPersonnelRow = (
    id: string,
    personnel_id: string,
    name: string,
    start_date: string | null = null,
    { title = null, end }: { title?: string | null; end?: string } = {},
  ) => {
    const [first_name, middle_name = "", last_name, suffix = ""] =
      name.includes("|")
        ? name.split("|")
        : [name.split(" ")[0], "", name.split(" ")[1]];
    return {
      agency_personnel_id: id,
      personnel_id,
      first_name,
      middle_name: middle_name || null,
      last_name,
      suffix: suffix || null,
      start_date,
      end_date: end ?? null,
      title,
    };
  };
  type Agency = {
    years?: number | null;
    path?: string;
    name?: string;
    rows?: number;
  };
  function context(
    rosters: Record<string, ReturnType<typeof agencyPersonnelRow>[]>,
    answers: Record<string, PersonNames> = {},
    {
      agencies = {},
      saved = memoryCache(),
      sql = [],
      reader,
    }: {
      agencies?: Record<string, Agency>;
      saved?: ReturnType<typeof memoryCache>;
      sql?: string[];
      reader?: PersonNameReader;
    } = {},
  ) {
    const lines: string[] = [];
    const asked: string[][] = [];
    const loaded: string[] = [];
    const client = {
      query: async (text: string, [id]: [string]) => {
        sql.push(text);
        if (text.includes("state_filing_period")) {
          const agency = agencies[id] ?? {};
          return {
            rows: Array(agency.rows ?? 1).fill({
              id,
              name: agency.name ?? `Agency ${id}`,
              location_path: agency.path ?? `/tx/${id}/`,
              filing_years: agency.years === undefined ? 2 : agency.years,
            }),
          };
        }
        if (text.includes("join personnel")) {
          loaded.push(id);
          return { rows: rosters[id] ?? [] };
        }
        return {
          rows: Object.values(rosters)
            .flat()
            .filter((row) => row.agency_personnel_id === id),
        };
      },
    } as unknown as DatabaseClient;
    const ledger = {
      sourceIdFor: async (_namespace: string, _kind: string, id: string) =>
        `src:${id}`,
      read: async (_namespace: string, kind: string, id: string) =>
        kind === "AgencyPersonnel"
          ? id.startsWith("src:")
            ? id.slice(4)
            : undefined
          : id === "unknown"
            ? undefined
            : id,
    } as unknown as SourceNameToCanonicalIdLedger;
    const data = createTransformDataContext(
      client,
      ledger,
      "org.subs",
      reader ??
        (async (texts) => {
          asked.push([...texts]);
          return texts.map((text) => answers[text]!);
        }),
      lines,
      saved.cache,
    );
    type Query = [
      text: string,
      recordDate?: string | null,
      agencies?: string[],
      kind?: "filed" | "event",
      record?: string,
    ];
    const queriesOf = (queries: Query[]): PersonnelQuery[] =>
      queries.map(
        ([
          text,
          value = null,
          agencyIds = ["a1"],
          kind = "event",
          record = "r1",
        ]) => ({
          record,
          agencyIds,
          text,
          recordDate: value === null ? null : { value, kind },
        }),
      );
    const resolve = async (...queries: Query[]) =>
      data.resolvePersonnel(queriesOf(queries));
    return { resolve, lines, asked, loaded, saved, data };
  }
  const link = (id: string) => [{ agencyPersonnelId: `src:${id}` }];

  it("leaves out an officer whose agency_personnel row started after the record", async () => {
    const { resolve } = context({
      a1: [agencyPersonnelRow("late", "p1", "John Smith", "2022-10-14")],
    });
    expect(
      await resolve(
        ["John Smith", "2021-05-06", ["a1"], "event", "r1"],
        ["John Smith", "2022-10-14", ["a1"], "event", "r2"],
        ["John Smith", "2022", ["a1"], "event", "r3"],
        ["John Smith", null, ["a1"], "event", "r4"],
      ),
    ).toEqual([[{ reason: "no-officer" }], ...Array(3).fill(link("late"))]);
  });

  it("links the agency_personnel row that started last by the record's date", async () => {
    const { resolve } = context({
      a1: [
        agencyPersonnelRow("early", "p1", "John Smith", "2012-01-03"),
        agencyPersonnelRow("late", "p1", "John Smith", "2022-10-14"),
      ],
    });
    expect(
      await resolve(
        ["John Smith", "2021-05-06", ["a1"], "event", "r1"],
        ["John Smith", "2023-06-27", ["a1"], "event", "r2"],
      ),
    ).toEqual([link("early"), link("late")]);
  });

  describe("the range of a filed case (design decision 2)", () => {
    const ended = (end: string) => ({
      a1: [agencyPersonnelRow("j", "p1", "John Smith", "2000-01-01", { end })],
    });
    it.each([
      ["ended exactly one period before", "2022-03-01", "2020-03-01", true],
      ["a day more than one period before", "2022-03-01", "2020-02-29", false],
      ["within the filing period", "2023-06-01", "2022-01-15", true],
      ["after the filing period", "2023-06-01", "2021-03-01", false],
    ])("%s", async (_name, filed, end, matches) => {
      expect(
        await context(ended(end)).resolve([
          "John Smith",
          filed,
          ["a1"],
          "filed",
        ]),
      ).toEqual(matches ? [link("j")] : [[{ reason: "no-officer" }]]);
    });

    it("counts only the start for an event", async () => {
      expect(
        await context(ended("2001-01-01")).resolve([
          "John Smith",
          "2022-03-01",
          ["a1"],
          "event",
        ]),
      ).toEqual([link("j")]);
    });

    it("reads a filing year as its last day with a start and its first day with an end", async () => {
      const { resolve } = context({
        a1: [
          agencyPersonnelRow("hired", "p1", "John Smith", "2022-05-01"),
          agencyPersonnelRow("left", "p2", "Ann Jones", "2000-01-01", {
            end: "2020-01-01",
          }),
        ],
      });
      expect(
        await resolve(
          ["John Smith", "2022", ["a1"], "filed"],
          ["Ann Jones", "2022", ["a1"], "filed"],
        ),
      ).toEqual([link("hired"), link("left")]);
    });

    it("links an agency_personnel row in range, not a later one that ended long before", async () => {
      const { resolve } = context({
        a1: [
          agencyPersonnelRow("A", "p1", "John Smith", "2000-01-01"),
          agencyPersonnelRow("B", "p1", "John Smith", "2010-01-01", {
            end: "2012-01-01",
          }),
        ],
      });
      expect(await resolve(["John Smith", "2020", ["a1"], "filed"])).toEqual([
        link("A"),
      ]);
    });

    it.each([
      ["has no state", { years: null, path: "/federal/fbi/" }],
      ["is in a state with no filing period", { years: null, path: "/zz/x/" }],
    ])(
      "stops when an agency_personnel row with an end is checked at an agency that %s",
      async (_name, agency) => {
        const { resolve } = context(
          {
            a1: [
              agencyPersonnelRow("j", "p1", "John Smith", "2000-01-01", {
                end: "2001-01-01",
              }),
            ],
          },
          {},
          { agencies: { a1: { ...agency, name: "Example Agency" } } },
        );
        await expect(
          resolve(["John Smith", "2022-03-01", ["a1"], "filed"]),
        ).rejects.toThrow(
          `no filing period is found for Example Agency (a1) at ${agency.path}`,
        );
        expect(
          await resolve(["John Smith", "2022-03-01", ["a1"], "event"]),
        ).toEqual([link("j")]);
      },
    );

    describe("at an agency with no filing period, a `filed` text with no saved match stops whenever any row there has an end", () => {
      const noPeriod = {
        agencies: {
          a1: { years: null, path: "/zz/x/", name: "Example Agency" },
        },
      };
      const stop =
        "no filing period is found for Example Agency (a1) at /zz/x/";

      it("stops when an open row comes before the ended row", async () => {
        const { resolve } = context(
          {
            a1: [
              agencyPersonnelRow("a", "p1", "John Smith", "2000-01-01"),
              agencyPersonnelRow("b", "p1", "John Smith", "1990-01-01", {
                end: "1995-01-01",
              }),
            ],
          },
          {},
          noPeriod,
        );
        await expect(
          resolve(["John Smith", "2022-03-01", ["a1"], "filed"]),
        ).rejects.toThrow(stop);
      });

      it("stops when the ended row started after the record's date", async () => {
        const { resolve } = context(
          {
            a1: [
              agencyPersonnelRow("a", "p1", "John Smith", "2023-01-01", {
                end: "2024-01-01",
              }),
            ],
          },
          {},
          noPeriod,
        );
        await expect(
          resolve(["John Smith", "2022-03-01", ["a1"], "filed"]),
        ).rejects.toThrow(stop);
      });

      it("stops before AI is asked about a text that needs it", async () => {
        const { resolve, asked } = context(
          {
            a1: [
              agencyPersonnelRow("a", "p1", "Robert Smith", "2000-01-01", {
                end: "2001-01-01",
              }),
            ],
          },
          { "Robert (Bob) Smith": { type: "name", names: ["Robert Smith"] } },
          noPeriod,
        );
        await expect(
          resolve(["Robert (Bob) Smith", "2022-03-01", ["a1"], "filed"]),
        ).rejects.toThrow(stop);
        expect(asked).toEqual([]);
      });

      it("stops for a text that names nobody (John Doe)", async () => {
        const { resolve, asked } = context(
          {
            a1: [
              agencyPersonnelRow("a", "p1", "John Smith", "2000-01-01", {
                end: "2001-01-01",
              }),
            ],
          },
          {},
          noPeriod,
        );
        await expect(
          resolve(["John Doe", "2022-03-01", ["a1"], "filed"]),
        ).rejects.toThrow(stop);
        expect(asked).toEqual([]);
      });

      it("returns a saved match without the stop", async () => {
        const saved = memoryCache();
        const roster = {
          a1: [
            agencyPersonnelRow("a", "p1", "John Smith", "2000-01-01", {
              end: "2021-01-01",
            }),
          ],
        };
        await context(roster, {}, { saved }).resolve([
          "John Smith",
          "2022-03-01",
          ["a1"],
          "filed",
        ]);
        expect(
          await context(roster, {}, { ...noPeriod, saved }).resolve([
            "John Smith",
            "2022-03-01",
            ["a1"],
            "filed",
          ]),
        ).toEqual([link("a")]);
      });
    });

    it("needs no filing period for an agency_personnel row with no end", async () => {
      const { resolve } = context(
        { a1: [agencyPersonnelRow("j", "p1", "John Smith", "2000-01-01")] },
        {},
        { agencies: { a1: { years: null } } },
      );
      expect(
        await resolve(["John Smith", "2022-03-01", ["a1"], "filed"]),
      ).toEqual([link("j")]);
    });

    it("reads the end and the filing period in the query of officers", async () => {
      const sql: string[] = [];
      await context(
        { a1: [agencyPersonnelRow("j", "p1", "John Smith")] },
        {},
        { sql },
      ).resolve(["John Smith"]);
      expect(sql.join("\n")).toContain("public.employment_end(ap)");
      expect(sql.join("\n")).toContain("site_location_ancestor");
    });
  });

  describe("the first officer that fits (design decision 23)", () => {
    it("links the longer service when two officers share the name", async () => {
      const { resolve } = context({
        a1: [
          agencyPersonnelRow("later", "p2", "John Smith", "2016-04-01"),
          agencyPersonnelRow("earlier", "p1", "John Smith", "2012-01-03"),
        ],
      });
      expect(await resolve(["John Smith", "2021-05-06"])).toEqual([
        link("earlier"),
      ]);
    });

    it("puts the same suffix before the longer service", async () => {
      const { resolve } = context({
        a1: [
          agencyPersonnelRow("plain", "p1", "John||Smith", "2001-01-01"),
          agencyPersonnelRow("jr", "p2", "John||Smith|Jr", "2010-01-01"),
        ],
      });
      expect(await resolve(["John Smith Jr", "2020"])).toEqual([link("jr")]);
    });

    it("puts a first name as written before an initial", async () => {
      const { resolve } = context({
        a1: [
          agencyPersonnelRow("initial", "p1", "J||Taylor", "2001-01-01"),
          agencyPersonnelRow("written", "p2", "James|I|Taylor", "2010-01-01"),
        ],
      });
      expect(await resolve(["James Taylor", "2020"])).toEqual([
        link("written"),
      ]);
    });

    it("counts the service of a person hired again from the first hiring", async () => {
      const { resolve } = context({
        a1: [
          agencyPersonnelRow("a2", "p1", "John|A|Smith", "2018-01-01"),
          agencyPersonnelRow("a1", "p1", "John|A|Smith", "2000-01-01", {
            end: "2005-01-01",
          }),
          agencyPersonnelRow("b", "p2", "John|B|Smith", "2010-01-01"),
        ],
      });
      expect(await resolve(["John Smith", "2020"])).toEqual([link("a2")]);
    });

    it("links the longer service of two who fit as short names, and the other can match other texts", async () => {
      const { resolve } = context({
        a1: [
          agencyPersonnelRow("bobby", "p2", "Bobby Smith", "2015-01-01"),
          agencyPersonnelRow("robert", "p1", "Robert Smith", "2005-01-01"),
        ],
      });
      expect(
        await resolve(["Bob Smith", "2020"], ["Bobby Smith", "2020"]),
      ).toEqual([link("robert"), link("bobby")]);
    });

    it("a submission entry two officers fit links the longer service, with no finding and no stop (owner, 2026-12-22: keep the order)", async () => {
      const { data } = context({
        a1: [
          agencyPersonnelRow("bobby", "p2", "Bobby Smith", "2015-01-01"),
          agencyPersonnelRow("robert", "p1", "Robert Smith", "2005-01-01"),
        ],
      });
      const dir = await mkdtemp(path.join(tmpdir(), "subs-two-fit-"));
      onTestFinished(() => rm(dir, { recursive: true, force: true }));
      const write = async (file: string, value: unknown) => {
        await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
        await writeFile(path.join(dir, file), JSON.stringify(value));
      };
      await write("submissions/verify/v-bob.json", {
        verificationId: "v-bob",
        submissionId: "bob",
        formName: "reportNew",
        verifiedAt: "2026-01-02T00:00:00Z",
      });
      await write("submissions/2026-01-01/reportNew/bob.json", {
        submissionId: "bob",
        receivedAt: "2026-01-01T10:00:00Z",
        payload: {
          formName: "reportNew",
          data: {
            title: "Bob",
            location: "5910 N MacArthur Blvd, Irving, TX 75039",
            incidentDate: "2020-06-01",
            "officers[0][name]": "Bob Smith",
            "officers[0][department]": "Test Police Department",
          },
        },
      });
      await write("submissions/status/bob.json", {
        submissionId: "bob",
        status: "approved",
      });
      await mkdir(path.join(dir, "state"));
      const manifest = await submissionsTransform({
        paths: [],
        readXlsx: (() => {
          throw new Error("unused");
        }) as never,
        state: path.join(dir, "state"),
        emit: async () => {},
        env: { SUBMISSIONS_BUCKET_DIR: dir },
        data: {
          ...data,
          resolveAgency: async () => ({ agencyId: "a1" }),
        },
      });
      const kinds = Object.fromEntries(
        manifest.artifacts.map((artifact) => [artifact.kind, artifact.records]),
      );
      expect(Object.keys(kinds.ReviewPersonnel ?? {})).toEqual([
        "bob|src:robert",
      ]);
      expect(
        JSON.stringify(Object.values(kinds.Reviews ?? {})[0]),
      ).not.toContain("officer-");
    });

    it("links John Smith Sr for the longer service when AI reads John Smith", async () => {
      const { resolve } = context(
        {
          a1: [
            agencyPersonnelRow("jr", "p2", "John||Smith|Jr", "2010-01-01"),
            agencyPersonnelRow("sr", "p1", "John||Smith|Sr", "2001-01-01"),
          ],
        },
        {
          "John Smith, Senior Corporal": {
            type: "name",
            names: ["John Smith"],
          },
        },
      );
      expect(
        await resolve(["John Smith, Senior Corporal", "2020", ["a1"], "filed"]),
      ).toEqual([link("sr")]);
    });

    it("puts a person with no start date last, then the lowest ID", async () => {
      const { resolve } = context({
        a1: [
          agencyPersonnelRow("c", "p3", "John Smith"),
          agencyPersonnelRow("b", "p2", "John Smith"),
          agencyPersonnelRow("z", "p1", "John Smith", "2019-01-01"),
        ],
      });
      expect(await resolve(["John Smith", "2020"])).toEqual([link("z")]);
      const undated = context({
        a1: [
          agencyPersonnelRow("c", "p3", "John Smith"),
          agencyPersonnelRow("b", "p2", "John Smith"),
        ],
      });
      expect(await undated.resolve(["John Smith", "2020"])).toEqual([
        link("b"),
      ]);
    });
  });

  describe("several agencies (design decision 24)", () => {
    // Owner, 2026-12-24: no agency is picked by its size.
    it("links nobody, and saves nothing, when officers fit at two agencies, whatever their sizes and order", async () => {
      const rosters = {
        small: [agencyPersonnelRow("houston", "p1", "J Taylor", "2001-01-01")],
        large: [
          agencyPersonnelRow("harris", "p2", "James Taylor", "2015-01-01"),
          agencyPersonnelRow("other", "p3", "Ann Jones", "2015-01-01"),
        ],
      };
      for (const agencies of [
        ["small", "large"],
        ["large", "small"],
      ]) {
        const sql: string[] = [];
        const { resolve, saved } = context(rosters, {}, { sql });
        expect(await resolve(["J. Taylor", null, agencies])).toEqual([
          [{ reason: "no-officer", name: "J. Taylor" }],
        ]);
        expect(saved.envelopes.size).toBe(0);
        // The agencies' agency_personnel rows are not counted.
        expect(sql.join("\n")).not.toContain("count(");
      }
    });

    it("links nobody when one person fits at two agencies", async () => {
      const { resolve } = context({
        b: [agencyPersonnelRow("of-b", "p1", "John Smith", "2001-01-01")],
        a: [agencyPersonnelRow("of-a", "p1", "John Smith", "2015-01-01")],
      });
      expect(await resolve(["John Smith", null, ["b", "a"]])).toEqual([
        [{ reason: "no-officer", name: "John Smith" }],
      ]);
    });

    it("links the first officer in the order of decision 23 at the one agency where officers fit", async () => {
      const { resolve } = context({
        a: [agencyPersonnelRow("x", "p1", "Ann Jones")],
        b: [
          agencyPersonnelRow("late", "p2", "John Smith", "2015-01-01"),
          agencyPersonnelRow("early", "p3", "John Smith", "2001-01-01"),
        ],
      });
      expect(await resolve(["John Smith", null, ["a", "b"]])).toEqual([
        link("early"),
      ]);
    });

    it("with no agency, gives a reason without asking AI or reading an agency", async () => {
      const text = "Officer Smith, individually and as an employee of the City";
      const { resolve, asked, loaded, saved } = context({
        a: [agencyPersonnelRow("x", "p1", "John Smith")],
      });
      expect(
        await resolve(
          ["John Smith", null, []],
          [text, null, []],
          ["John Doe", null, []],
        ),
      ).toEqual([
        [{ reason: "no-officer" }],
        [{ reason: "no-officer" }],
        [{ reason: "not-a-person" }],
      ]);
      expect(asked).toEqual([]);
      expect(loaded).toEqual([]);
      expect(saved.envelopes.size).toBe(0);
    });

    it("with no agency, returns the saved match", async () => {
      const saved = memoryCache();
      const rosters = { a: [agencyPersonnelRow("of-a", "p1", "John Smith")] };
      await context(rosters, {}, { saved }).resolve([
        "John Smith",
        null,
        ["a"],
      ]);
      const later = context(rosters, {}, { saved });
      expect(await later.resolve(["John Smith", null, []])).toEqual([
        link("of-a"),
      ]);
      expect(later.loaded).toEqual([]);
    });

    it("links the officer of the one agency where an officer fits", async () => {
      const { resolve } = context(
        {
          large: [
            agencyPersonnelRow("x", "p1", "John Smith"),
            agencyPersonnelRow("y", "p2", "Ann Jones"),
          ],
          small: [agencyPersonnelRow("z", "p3", "Mary Lee")],
        },
        {},
      );
      expect(await resolve(["Mary Lee", null, ["large", "small"]])).toEqual([
        link("z"),
      ]);
    });

    it("asks AI once and matches each name at each agency", async () => {
      const text = "Officer Smith, individually and as an employee of the City";
      const { resolve, asked } = context(
        {
          first: [
            agencyPersonnelRow("x", "p1", "I Smith"),
            agencyPersonnelRow("y", "p2", "Ann Jones"),
          ],
          second: [agencyPersonnelRow("z", "p3", "E Smith")],
        },
        { [text]: { type: "name", names: ["Smith"] } },
      );
      expect(await resolve([text, null, ["first", "second"]])).toEqual([
        [{ reason: "no-officer", name: "Smith" }],
      ]);
      expect(asked).toEqual([[text]]);
    });

    it.each<[string, PersonNames | undefined, unknown]>([
      ["John Doe", undefined, { reason: "not-a-person" }],
      ["Smith & John Co", { type: "not-name" }, { reason: "not-a-person" }],
      [
        "John Smith (x)",
        { type: "unknown", reason: "?" },
        { reason: "name-unknown" },
      ],
      [
        "John Smith / y",
        { type: "ai-not-reached", reason: "down" },
        { reason: "ai-not-reached" },
      ],
      ["Nobody Here", undefined, { reason: "no-officer" }],
    ])(
      "gives %s the reason it has with one agency",
      async (text, answer, reason) => {
        const { resolve } = context(
          {
            a: [agencyPersonnelRow("x", "p1", "Ann Jones")],
            b: [
              agencyPersonnelRow("y", "p2", "John Smith", "2020-01-01", {
                end: "2021-01-01",
              }),
            ],
          },
          answer === undefined ? {} : { [text]: answer },
        );
        expect(await resolve([text, null, ["a", "b"]])).toEqual([[reason]]);
      },
    );
  });

  describe("saved matches (design decision 25)", () => {
    const rosterOf = (
      ...agencyPersonnel: ReturnType<typeof agencyPersonnelRow>[]
    ) => ({ a1: agencyPersonnel });

    it("keeps the match of an earlier run when a later run has an officer who fits better", async () => {
      const saved = memoryCache();
      const first = context(
        rosterOf(
          agencyPersonnelRow("initial", "p1", "J||Taylor", "2001-01-01"),
        ),
        { "James Taylor": { type: "name", names: ["James Taylor"] } },
        { saved },
      );
      expect(await first.resolve(["James Taylor"])).toEqual([link("initial")]);
      const later = context(
        rosterOf(
          agencyPersonnelRow("initial", "p1", "J||Taylor", "2001-01-01"),
          agencyPersonnelRow("written", "p2", "James||Taylor", "2001-01-01"),
        ),
        {},
        { saved },
      );
      expect(await later.resolve(["James Taylor"])).toEqual([link("initial")]);
    });

    it("saves the match under the source, the record and the text", async () => {
      const saved = memoryCache();
      await context(
        rosterOf(agencyPersonnelRow("j", "p1", "John Smith")),
        {},
        { saved },
      ).resolve(["Sgt. John Smith", null, ["a1"], "event", "case-9"]);
      const [envelope] = [...saved.envelopes.values()];
      expect(envelope!.spec.request).toEqual({
        service: "intake",
        operation: "officer-match",
        parameters: { record: "case-9" },
        inputs: [
          {
            name: "text",
            sha256: createHash("sha256").update("sgt john smith").digest("hex"),
          },
        ],
      });
      expect(envelope!.spec.outcomes).toEqual([
        {
          status: "succeeded",
          startedAt: "2026-12-20T00:00:00.000Z",
          completedAt: "2026-12-20T00:00:00.000Z",
          response: { results: [{ agencyPersonnelId: "src:j" }] },
          commandId: "transform-1",
          intakeVersion: "test",
        },
      ]);
    });

    it("returns the saved match of a text without reading its names again or asking AI", async () => {
      const saved = memoryCache();
      const text = "Robert (Bob) Smith";
      const agencyPersonnel = rosterOf(
        agencyPersonnelRow("rob", "p1", "Robert Smith", "2001-01-01"),
        agencyPersonnelRow("bob", "p2", "Bob Smith", "2010-01-01"),
      );
      await context(
        agencyPersonnel,
        { [text]: { type: "name", names: ["Robert Smith"] } },
        { saved },
      ).resolve([text]);
      const later = context(
        agencyPersonnel,
        { [text]: { type: "name", names: ["Bob Smith"] } },
        { saved },
      );
      expect(await later.resolve([text])).toEqual([link("rob")]);
      expect(later.asked).toEqual([]);
    });

    it("returns the saved match even when today's officers give the text no candidate", async () => {
      const saved = memoryCache();
      await context(
        rosterOf(agencyPersonnelRow("j", "p1", "John Smith")),
        {},
        { saved },
      ).resolve(["John Smith"]);
      const later = context(rosterOf(), {}, { saved });
      expect(await later.resolve(["John Smith"])).toEqual([link("j")]);
      expect(later.loaded).toEqual([]);
    });

    it("saves every person matched in a text as one list, and returns it", async () => {
      const saved = memoryCache();
      const text = "Robert and Mary Smith";
      const agencyPersonnel = rosterOf(
        agencyPersonnelRow("rob", "p1", "Robert Smith"),
        agencyPersonnelRow("mary", "p2", "Mary Smith"),
      );
      await context(
        agencyPersonnel,
        { [text]: { type: "name", names: ["Robert Smith", "Mary Smith"] } },
        { saved },
      ).resolve([text]);
      const [envelope] = [...saved.envelopes.values()];
      expect(envelope!.spec.outcomes.map(({ response }) => response)).toEqual([
        {
          results: [
            { agencyPersonnelId: "src:rob" },
            { agencyPersonnelId: "src:mary" },
          ],
        },
      ]);
      expect(
        await context(agencyPersonnel, {}, { saved }).resolve([text]),
      ).toEqual([
        [{ agencyPersonnelId: "src:rob" }, { agencyPersonnelId: "src:mary" }],
      ]);
    });

    it("returns the saved match as is for a file of another agency, without a new outcome", async () => {
      const saved = memoryCache();
      const rosters = {
        a: [agencyPersonnelRow("of-a", "p1", "John Smith")],
        b: [agencyPersonnelRow("of-b", "p2", "John Smith")],
      };
      await context(rosters, {}, { saved }).resolve([
        "John Smith",
        null,
        ["a"],
      ]);
      const later = context(rosters, {}, { saved });
      expect(await later.resolve(["John Smith", null, ["b"]])).toEqual([
        link("of-a"),
      ]);
      const [envelope] = [...saved.envelopes.values()];
      expect(envelope!.spec.outcomes).toHaveLength(1);
      expect(later.lines).toEqual([NONE_NOT_REACHED]);
    });

    // Owner, 2026-12-24: "once matched, it should never move".
    it("keeps the match at its agency when a later run is given more agencies where an officer fits", async () => {
      const saved = memoryCache();
      const rosters = {
        a: [agencyPersonnelRow("of-a", "p1", "John Smith")],
        b: [agencyPersonnelRow("of-b", "p2", "John Smith")],
      };
      const first = context(rosters, {}, { saved });
      expect(await first.resolve(["John Smith", null, ["a"]])).toEqual([
        link("of-a"),
      ]);
      // Without the saved match, the later run links nobody.
      expect(
        await context(rosters).resolve(["John Smith", null, ["b", "a"]]),
      ).toEqual([[{ reason: "no-officer", name: "John Smith" }]]);
      const later = context(rosters, {}, { saved });
      expect(await later.resolve(["John Smith", null, ["b", "a"]])).toEqual([
        link("of-a"),
      ]);
      expect(later.loaded).toEqual([]);
    });

    it("keeps the match at its agency when a later run is given only another agency of the record", async () => {
      const saved = memoryCache();
      const rosters = {
        a: [agencyPersonnelRow("of-a", "p1", "John Smith")],
        b: [agencyPersonnelRow("of-b", "p2", "John Smith")],
      };
      const first = context(rosters, {}, { saved });
      expect(await first.resolve(["John Smith", null, ["a"]])).toEqual([
        link("of-a"),
      ]);
      const later = context(rosters, {}, { saved });
      expect(await later.resolve(["John Smith", null, ["b"]])).toEqual([
        link("of-a"),
      ]);
      expect(later.loaded).toEqual([]);
      const [envelope] = [...saved.envelopes.values()];
      expect(envelope!.spec.outcomes).toHaveLength(1);
    });

    it("stops on a saved match it cannot read, naming the record and the source", async () => {
      const saved = memoryCache();
      const first = context(
        rosterOf(agencyPersonnelRow("j", "p1", "John Smith")),
        {},
        {
          saved,
        },
      );
      await first.resolve(["John Smith"]);
      const [envelope] = [...saved.envelopes.values()];
      await saved.cache.appendOutcome(envelope!.spec.request, {
        ...envelope!.spec.outcomes[0]!,
        response: { agencyPersonnelIds: [""] },
      });
      await expect(
        context(
          rosterOf(agencyPersonnelRow("j", "p1", "John Smith")),
          {},
          {
            saved,
          },
        ).resolve(["John Smith"]),
      ).rejects.toThrow(
        /^org\.subs: the saved match of record r1 cannot be read: /,
      );
    });

    it("reads the saved matches of a call's unique queries at once, and gives the results in query order", async () => {
      const saved = memoryCache();
      const roster = rosterOf(
        agencyPersonnelRow("j", "p1", "John Smith"),
        agencyPersonnelRow("jones", "p2", "Ann Jones"),
      );
      await context(roster, {}, { saved }).resolve([
        "John Smith",
        null,
        ["a1"],
        "event",
        "r1",
      ]);
      const read = saved.cache.readCallResult;
      let waiting = 0;
      let most = 0;
      saved.cache.readCallResult = async (request) => {
        waiting += 1;
        most = Math.max(most, waiting);
        await new Promise((resolve) => setTimeout(resolve, 20));
        waiting -= 1;
        return read(request);
      };
      expect(
        await context(roster, {}, { saved }).resolve(
          ["John Smith", null, ["a1"], "event", "r1"],
          ["Ann Jones", null, ["a1"], "event", "r2"],
          ["John Smith", null, ["a1"], "event", "r1"],
        ),
      ).toEqual([link("j"), link("jones"), link("j")]);
      expect(most).toBe(2);
    });

    it("stops on the first unreadable saved match in query order, even when a later one fails first", async () => {
      const saved = memoryCache();
      const roster = rosterOf(
        agencyPersonnelRow("j", "p1", "John Smith"),
        agencyPersonnelRow("jones", "p2", "Ann Jones"),
      );
      await context(roster, {}, { saved }).resolve(
        ["John Smith", null, ["a1"], "event", "r1"],
        ["Ann Jones", null, ["a1"], "event", "r2"],
      );
      for (const envelope of [...saved.envelopes.values()])
        await saved.cache.appendOutcome(envelope.spec.request, {
          ...envelope.spec.outcomes[0]!,
          response: { agencyPersonnelIds: [""] },
        });
      const read = saved.cache.readCallResult;
      saved.cache.readCallResult = async (request) => {
        if (request.parameters?.record === "r1")
          await new Promise((resolve) => setTimeout(resolve, 20));
        return read(request);
      };
      await expect(
        context(roster, {}, { saved }).resolve(
          ["John Smith", null, ["a1"], "event", "r1"],
          ["Ann Jones", null, ["a1"], "event", "r2"],
        ),
      ).rejects.toThrow(
        /^org\.subs: the saved match of record r1 cannot be read: /,
      );
    });

    it.each([
      ["results that is not a list", { results: "src:j" }],
      ["a link that is not text", { results: [{ agencyPersonnelId: 5 }] }],
      [
        "a reason it does not know",
        { results: [{ reason: "guessed", name: "John Smith" }] },
      ],
    ])(
      "stops on a saved match of the current shape with %s (decision 25)",
      async (_name, response) => {
        const saved = memoryCache();
        await context(
          rosterOf(agencyPersonnelRow("j", "p1", "John Smith")),
          {},
          {
            saved,
          },
        ).resolve(["John Smith"]);
        const [envelope] = [...saved.envelopes.values()];
        await saved.cache.appendOutcome(envelope!.spec.request, {
          ...envelope!.spec.outcomes[0]!,
          response,
        });
        await expect(
          context(
            rosterOf(agencyPersonnelRow("j", "p1", "John Smith")),
            {},
            {
              saved,
            },
          ).resolve(["John Smith"]),
        ).rejects.toThrow(
          /^org\.subs: the saved match of record r1 cannot be read: /,
        );
      },
    );

    it("stops on a saved match of the earlier shape (owner, 2026-12-22)", async () => {
      const saved = memoryCache();
      const first = context(
        rosterOf(agencyPersonnelRow("j", "p1", "John Smith")),
        {},
        {
          saved,
        },
      );
      await first.resolve(["John Smith"]);
      const [envelope] = [...saved.envelopes.values()];
      await saved.cache.appendOutcome(envelope!.spec.request, {
        ...envelope!.spec.outcomes[0]!,
        response: { agencyPersonnelIds: ["src:j"] },
      });
      await expect(
        context(
          rosterOf(agencyPersonnelRow("j", "p1", "John Smith")),
          {},
          {
            saved,
          },
        ).resolve(["John Smith"]),
      ).rejects.toThrow(
        /^org\.subs: the saved match of record r1 cannot be read: /,
      );
    });
    it("returns the saved match as is when the database no longer has its agency_personnel row, and logs nothing", async () => {
      const saved = memoryCache();
      await context(
        rosterOf(agencyPersonnelRow("old", "p1", "John Smith")),
        {},
        { saved },
      ).resolve(["John Smith"]);
      const later = context(
        rosterOf(agencyPersonnelRow("new", "p2", "John Smith")),
        {},
        { saved },
      );
      expect(await later.resolve(["John Smith"])).toEqual([link("old")]);
      const [envelope] = [...saved.envelopes.values()];
      expect(envelope!.spec.outcomes).toHaveLength(1);
      expect(later.lines).toEqual([NONE_NOT_REACHED]);
    });

    it("does not append the same match twice", async () => {
      const saved = memoryCache();
      const agencyPersonnel = rosterOf(
        agencyPersonnelRow("j", "p1", "John Smith"),
      );
      await context(agencyPersonnel, {}, { saved }).resolve(
        ["John Smith"],
        ["John Smith"],
      );
      await context(agencyPersonnel, {}, { saved }).resolve(["John Smith"]);
      const [envelope] = [...saved.envelopes.values()];
      expect(envelope!.spec.outcomes).toHaveLength(1);
    });

    it("saves nothing for a person with no match", async () => {
      const saved = memoryCache();
      await context(
        rosterOf(agencyPersonnelRow("j", "p1", "John Smith", "2020-01-01")),
        {},
        { saved },
      ).resolve(["John Smith", "2010"]);
      expect(saved.envelopes.size).toBe(0);
    });

    it("saves each person's result when one of two named people matches, and a later run gives the same results with no AI (owner, 2026-12-22)", async () => {
      const saved = memoryCache();
      const rosters = { a1: [agencyPersonnelRow("rob", "p1", "Robert Jones")] };
      const text = "Robert Jones as next friend of Mary Smith";
      const answers = {
        [text]: {
          type: "name" as const,
          names: ["Robert Jones", "Mary Smith"],
        },
      };
      expect(
        await context(rosters, answers, { saved }).resolve([
          text,
          null,
          ["a1"],
        ]),
      ).toEqual([
        [link("rob")[0], { reason: "no-officer", name: "Mary Smith" }],
      ]);
      const [envelope] = [...saved.envelopes.values()];
      expect(envelope!.spec.outcomes.map(({ response }) => response)).toEqual([
        {
          results: [
            link("rob")[0],
            { reason: "no-officer", name: "Mary Smith" },
          ],
        },
      ]);
      const later = context(rosters, answers, { saved });
      expect(await later.resolve([text, null, ["a1"]])).toEqual([
        [link("rob")[0], { reason: "no-officer", name: "Mary Smith" }],
      ]);
      expect(later.asked).toEqual([]);
    });

    it("saves nothing when a text names two people and neither matches", async () => {
      const saved = memoryCache();
      const text = "Robert Jones as next friend of Mary Smith";
      expect(
        await context(
          { a1: [agencyPersonnelRow("x", "p1", "Robert Smith")] },
          { [text]: { type: "name", names: ["Robert Jones", "Mary Smith"] } },
          { saved },
        ).resolve([text, null, ["a1"]]),
      ).toEqual([
        [
          { reason: "no-officer", name: "Robert Jones" },
          { reason: "no-officer", name: "Mary Smith" },
        ],
      ]);
      expect(saved.envelopes.size).toBe(0);
    });

    it("gives one result for each person when two names in one text match the same officer, and a later run gives the same two (owner, 2026-12-22)", async () => {
      const saved = memoryCache();
      const text = "Robert Jones aka Bob Jones";
      const first = await context(
        { a1: [agencyPersonnelRow("rob", "p1", "Robert Jones")] },
        { [text]: { type: "name", names: ["Robert Jones", "Bob Jones"] } },
        { saved },
      ).resolve([text, null, ["a1"]]);
      // One result for each person, saved as the first run gave it.
      expect(first).toEqual([[...link("rob"), ...link("rob")]]);
      const [envelope] = [...saved.envelopes.values()];
      expect(envelope!.spec.outcomes[0]!.response).toEqual({
        results: [...link("rob"), ...link("rob")],
      });
      // A later run reads the saved match: the same two, and AI is not asked.
      const later = context(
        { a1: [agencyPersonnelRow("rob", "p1", "Robert Jones")] },
        { [text]: { type: "not-name" } },
        { saved },
      );
      expect(await later.resolve([text, null, ["a1"]])).toEqual([
        [...link("rob"), ...link("rob")],
      ]);
      expect(later.asked).toEqual([]);
    });
  });

  it("asks AI once about all texts that are not plain names, and gives the results in the order of the queries", async () => {
    const { resolve, asked, loaded, lines } = context(
      {
        a1: [agencyPersonnelRow("smith", "p1", "Robert Smith")],
        a2: [agencyPersonnelRow("jones", "p2", "Ann Jones")],
      },
      {
        "Robert and Mary Smith": {
          type: "name",
          names: ["Robert Smith", "Mary Smith"],
        },
        "Smith & Robert LLC": { type: "not-name" },
        "Ann Jones (unclear)": { type: "unknown", reason: "unclear" },
        "Ann Jones / late": { type: "ai-not-reached", reason: "down" },
      },
    );
    expect(
      await resolve(
        ["Robert and Mary Smith"],
        ["Bob Smith"],
        ["Smith & Robert LLC"],
        ["Ann Jones (unclear)", null, ["a2"]],
        ["Nobody Here", null, ["a2"]],
        ["Ann Jones / late", null, ["a2"]],
      ),
    ).toEqual([
      [link("smith")[0], { reason: "no-officer", name: "Mary Smith" }],
      link("smith"),
      [{ reason: "not-a-person" }],
      [{ reason: "name-unknown" }],
      [{ reason: "no-officer" }],
      [{ reason: "ai-not-reached" }],
    ]);
    expect(asked).toEqual([
      [
        "Robert and Mary Smith",
        "Smith & Robert LLC",
        "Ann Jones (unclear)",
        "Ann Jones / late",
      ],
    ]);
    expect(loaded).toEqual(["a1", "a2"]);
    expect(lines).toEqual([
      'org.subs: AI read "Smith & Robert LLC" as no person; no officer linked.',
      "org.subs: 1 text(s) not asked because AI was not reached.",
    ]);
  });

  it("matches queries with the same record and text once, against the agencies of all of them, and gives each that result", async () => {
    const { resolve } = context({
      a1: [agencyPersonnelRow("jones", "p1", "Ann Jones")],
      a2: [agencyPersonnelRow("smith", "p2", "Robert Smith")],
    });
    expect(
      await resolve(
        ["Robert Smith", null, ["a1"], "event", "r1"],
        ["Robert Smith", null, ["a2"], "event", "r1"],
      ),
    ).toEqual([link("smith"), link("smith")]);
  });

  it("stops when queries with the same record and text have different record dates, and gives each merged query its own result list", async () => {
    const { resolve } = context({
      a1: [agencyPersonnelRow("smith", "p1", "Robert Smith")],
    });
    await expect(
      resolve(
        ["Robert Smith", "2020-01-01", ["a1"], "event", "r1"],
        ["Robert Smith", "2021-01-01", ["a1"], "event", "r1"],
      ),
    ).rejects.toThrow(
      `org.subs: record r1 has the text with SHA-256 ${createHash("sha256").update(textKey("Robert Smith")).digest("hex")} with two record dates, {"value":"2020-01-01","kind":"event"} and {"value":"2021-01-01","kind":"event"} (invariant broken).`,
    );
    // The same value with another kind, and no date beside a date.
    await expect(
      resolve(
        ["Robert Smith", "2020-01-01", ["a1"], "event", "r1"],
        ["Robert Smith", "2020-01-01", ["a1"], "filed", "r1"],
      ),
    ).rejects.toThrow(
      'with two record dates, {"value":"2020-01-01","kind":"event"} and {"value":"2020-01-01","kind":"filed"} (invariant broken).',
    );
    await expect(
      resolve(
        ["Robert Smith", null, ["a1"], "event", "r1"],
        ["Robert Smith", "2020-01-01", ["a1"], "event", "r1"],
      ),
    ).rejects.toThrow(
      'with two record dates, null and {"value":"2020-01-01","kind":"event"} (invariant broken).',
    );
    const [first, second] = await resolve(
      ["Robert Smith", null, ["a1"], "event", "r1"],
      ["Robert Smith", null, ["a1"], "event", "r1"],
    );
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });

  it("gives one not-a-person result for a text whose AI names are all Doe names (design decision 1)", async () => {
    const text = "Robert Smith Sr. and partner";
    const { resolve, asked } = context(
      { a1: [agencyPersonnelRow("smith", "p1", "Robert||Smith|Jr.")] },
      { [text]: { type: "name", names: ["John Doe", "Jane Doe"] } },
    );
    expect(await resolve([text, null, ["a1"]])).toEqual([
      [{ reason: "not-a-person" }],
    ]);
    expect(asked).toEqual([[text]]);
  });

  it("does not log a text AI read for one record when the same text is a plain name linked in another", async () => {
    const { resolve, lines, asked } = context(
      {
        a1: [agencyPersonnelRow("smith", "p1", "Robert||Smith|Sr.")],
        a2: [agencyPersonnelRow("junior", "p2", "Robert||Smith|Jr.")],
      },
      { "Robert Smith Sr.": { type: "name", names: ["Robert Smith Sr."] } },
    );
    expect(
      await resolve(
        ["Robert Smith Sr.", null, ["a1"], "event", "r1"],
        ["Robert Smith Sr.", null, ["a2"], "event", "r2"],
      ),
    ).toEqual([
      link("smith"),
      [{ reason: "no-officer", name: "Robert Smith Sr." }],
    ]);
    // The second record's text went to AI; the first was a plain name.
    expect(asked).toEqual([["Robert Smith Sr."]]);
    expect(lines.filter((line) => line.includes("AI read"))).toEqual([]);
  });

  it.each([
    ["first", ["a1", "a2"]],
    ["second", ["a2", "a1"]],
  ] as const)(
    'keeps a text out of the "no officer linked" log when it is linked in the %s of two records',
    async (_which, [firstAgency, secondAgency]) => {
      const text = "Robert Smith Sr.";
      const { resolve, lines, asked } = context(
        {
          a1: [agencyPersonnelRow("smith", "p1", "Robert||Smith|Sr.")],
          a2: [agencyPersonnelRow("junior", "p2", "Robert||Smith|Jr.")],
        },
        { [text]: { type: "name", names: [text] } },
      );
      const results = await resolve(
        [text, null, [firstAgency], "event", "r1"],
        [text, null, [secondAgency], "event", "r2"],
      );
      // One record links; the other went to AI and links nobody.
      expect(
        results.flat().filter((result) => "agencyPersonnelId" in result),
      ).toHaveLength(1);
      expect(asked).toEqual([[text]]);
      expect(
        lines.filter((line) => line.includes("no officer linked")),
      ).toEqual([]);
    },
  );

  it("does not log a text AI read for one record when the same text is linked in another through its saved match", async () => {
    const saved = memoryCache();
    const rosters = {
      a1: [agencyPersonnelRow("smith", "p1", "Robert||Smith|Sr.")],
      a2: [agencyPersonnelRow("junior", "p2", "Robert||Smith|Jr.")],
    };
    const answers = {
      "Robert Smith Sr.": {
        type: "name" as const,
        names: ["Robert Smith Sr."],
      },
    };
    await context(rosters, answers, { saved }).resolve([
      "Robert Smith Sr.",
      null,
      ["a1"],
      "event",
      "r1",
    ]);
    const later = context(rosters, answers, { saved });
    expect(
      await later.resolve(
        ["Robert Smith Sr.", null, ["a1"], "event", "r1"],
        ["Robert Smith Sr.", null, ["a2"], "event", "r2"],
      ),
    ).toEqual([
      link("smith"),
      [{ reason: "no-officer", name: "Robert Smith Sr." }],
    ]);
    expect(later.lines.filter((line) => line.includes("AI read"))).toEqual([]);
  });

  it("matches one record and text once in a run, whatever agencies each query gives, and saves that match once", async () => {
    const saved = memoryCache();
    const rosters = {
      a1: [agencyPersonnelRow("x", "p1", "John Smith")],
      // An officer who fits at both agencies would link nobody (decision 24).
      a2: [agencyPersonnelRow("y", "p2", "Ann Jones")],
    };
    const first = context(rosters, {}, { saved });
    const once = await first.resolve(
      ["John Smith", null, ["a1"], "event", "case-1"],
      ["John Smith", null, ["a2"], "event", "case-1"],
    );
    expect(once).toEqual([link("x"), link("x")]);
    const again = await context(rosters, {}, { saved }).resolve(
      ["John Smith", null, ["a1"], "event", "case-1"],
      ["John Smith", null, ["a2"], "event", "case-1"],
    );
    expect(again).toEqual(once);
    expect([...saved.envelopes.values()][0]!.spec.outcomes).toHaveLength(1);
  });

  it("logs a saved not-name answer for a text naming an officer of the agency in each run", async () => {
    const saved = memoryCache();
    const rosters = { a1: [agencyPersonnelRow("smith", "p1", "John Smith")] };
    const text = "John Smith as next friend of M.S.";
    for (let runNumber = 1; runNumber <= 2; runNumber += 1) {
      const { resolve, lines } = context(
        rosters,
        { [text]: { type: "not-name" } },
        { saved },
      );
      expect(await resolve([text, null, ["a1"]])).toEqual([
        [{ reason: "not-a-person" }],
      ]);
      expect(lines).toContain(
        `org.subs: AI read "${text}" as no person; no officer linked.`,
      );
    }
  });

  it("links a name AI could not read in one run when the next run reads it", async () => {
    const saved = memoryCache();
    const rosters = { a2: [agencyPersonnelRow("jones", "p2", "Ann Jones")] };
    const first = context(
      rosters,
      { "Ann Jones / late": { type: "ai-not-reached", reason: "down" } },
      { saved },
    );
    expect(await first.resolve(["Ann Jones / late", null, ["a2"]])).toEqual([
      [{ reason: "ai-not-reached" }],
    ]);
    const next = context(
      rosters,
      { "Ann Jones / late": { type: "name", names: ["Ann Jones"] } },
      { saved },
    );
    expect(await next.resolve(["Ann Jones / late", null, ["a2"]])).toEqual([
      link("jones"),
    ]);
    expect(next.asked).toEqual([["Ann Jones / late"]]);
  });

  it("logs an AI answer only when its text linked nobody in the whole run", async () => {
    const { resolve, lines } = context(
      {
        a1: [agencyPersonnelRow("smith", "p1", "Robert Smith")],
        a2: [agencyPersonnelRow("k", "p3", "K Smith")],
      },
      { "Bob Smith (K-9)": { type: "name", names: ["Bob Smith"] } },
    );
    await resolve(
      ["Bob Smith (K-9)", null, ["a2"], "event", "r1"],
      ["Bob Smith (K-9)", null, ["a1"], "event", "r1b"],
    );
    expect(lines).toEqual([NONE_NOT_REACHED]);
    // Another record, so it has no saved match.
    await resolve(["Bob Smith (K-9)", null, ["a2"], "event", "r2"]);
    expect(lines.slice(1)).toEqual([
      'org.subs: AI read "Bob Smith (K-9)" as "Bob Smith"; no officer linked.',
      NONE_NOT_REACHED,
    ]);
  });

  it("says for each record that its record date is not a date, and then leaves nobody out by date", async () => {
    const { resolve, lines } = context({
      a1: [agencyPersonnelRow("late", "p1", "John Smith", "2022-10-14")],
    });
    expect(
      await resolve(
        ["John Smith", "2023-02-30", ["a1"], "event", "r1"],
        ["John Smith", "2023-02-30", ["a1"], "event", "r2"],
        ["John Smith", " ", ["a1"], "event", "r3"],
      ),
    ).toEqual(Array(3).fill(link("late")));
    expect(lines.filter((line) => line.includes("not a date"))).toEqual([
      'org.subs: the record date "2023-02-30" of r1 is not a date, so no officer is left out by date.',
      'org.subs: the record date "2023-02-30" of r2 is not a date, so no officer is left out by date.',
    ]);
  });

  it("links each of two people in one text when both are officers of the agency", async () => {
    const { resolve } = context(
      {
        a1: [
          agencyPersonnelRow("robert", "p1", "Robert Smith"),
          agencyPersonnelRow("mary", "p2", "Mary Smith"),
        ],
      },
      {
        "Robert and Mary Smith": {
          type: "name",
          names: ["Robert Smith", "Mary Smith"],
        },
      },
    );
    expect(await resolve(["Robert and Mary Smith"])).toEqual([
      [link("robert")[0], link("mary")[0]],
    ]);
  });

  it("links only the officer of the record's agency when another agency has an officer with the same name", async () => {
    const { resolve, loaded } = context({
      a: [agencyPersonnelRow("of-a", "p1", "John Smith")],
      b: [agencyPersonnelRow("of-b", "p2", "John Smith")],
    });
    expect(await resolve(["John Smith", null, ["b"]])).toEqual([link("of-b")]);
    expect(loaded).toEqual(["b"]);
  });

  it("links an officer in a later run when the earlier run matched nobody", async () => {
    const saved = memoryCache();
    const first = context(
      { a1: [agencyPersonnelRow("x", "p1", "Ann Jones")] },
      {},
      { saved },
    );
    expect(await first.resolve(["John Smith"])).toEqual([
      [{ reason: "no-officer" }],
    ]);
    const later = context(
      {
        a1: [
          agencyPersonnelRow("x", "p1", "Ann Jones"),
          agencyPersonnelRow("j", "p2", "John Smith"),
        ],
      },
      {},
      { saved },
    );
    expect(await later.resolve(["John Smith"])).toEqual([link("j")]);
  });

  it("stops when AI gives fewer answers than texts", async () => {
    const { resolve } = context(
      { a1: [agencyPersonnelRow("smith", "p1", "Robert Smith")] },
      {},
      { reader: async () => [] },
    );
    await expect(resolve(["Robert and Mary Smith"])).rejects.toThrow(
      "org.subs: AI gave 0 answer(s) for 1 text(s).",
    );
  });

  it("stops when the database has more than one row about an agency", async () => {
    const { resolve } = context(
      { a1: [agencyPersonnelRow("j", "p1", "John Smith")] },
      {},
      { agencies: { a1: { rows: 2, name: "Example Agency" } } },
    );
    await expect(resolve(["John Smith"])).rejects.toThrow(
      "Agency a1 (source id a1 in org.subs) has 2 rows of its location and filing period; expected one.",
    );
  });

  it("loads an agency again after a failed load", async () => {
    const agencies = { a1: { rows: 2 } };
    const { resolve } = context(
      { a1: [agencyPersonnelRow("j", "p1", "John Smith")] },
      {},
      { agencies },
    );
    await expect(resolve(["John Smith"])).rejects.toThrow(/expected one/);
    agencies.a1.rows = 1;
    expect(await resolve(["John Smith"])).toEqual([link("j")]);
  });

  it("fails on an agency the database does not have", async () => {
    await expect(
      context({}).resolve(["John Smith", null, ["unknown"]]),
    ).rejects.toThrow(/resolves to no canonical agency/);
  });
});
