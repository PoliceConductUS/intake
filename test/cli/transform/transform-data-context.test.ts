import { describe, it, expect } from "vitest";
import { createTransformDataContext as createContext } from "../../../src/cli/transform/personnel-resolver.js";
import type {
  PersonNameReader,
  PersonNames,
} from "../../../src/shared/names/person-name-reader.js";
import type { DatabaseClient } from "../../../src/cli/database/index.js";
import type { SourceNameToCanonicalIdLedger } from "../../../src/cli/state/source-name-to-canonical-id/index.js";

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

const createTransformDataContext = (
  client: DatabaseClient,
  ledger: SourceNameToCanonicalIdLedger,
  namespace: string,
  readNames: PersonNameReader = async () => [],
  lines: string[] = [],
) =>
  createContext(client, ledger, namespace, readNames, {
    info: (line) => lines.push(line),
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
  const job = (
    id: string,
    personnel_id: string,
    name: string,
    start_date: string | null = null,
    title: string | null = null,
  ) => {
    const [first_name, last_name] = name.split(" ");
    return {
      agency_personnel_id: id,
      personnel_id,
      first_name,
      middle_name: null,
      last_name,
      suffix: null,
      start_date,
      title,
    };
  };
  function context(
    rosters: Record<string, unknown[]>,
    answers: Record<string, PersonNames> = {},
  ) {
    const lines: string[] = [];
    const asked: string[][] = [];
    const loaded: string[] = [];
    const client = {
      query: async (_sql: string, [agency]: [string]) => {
        loaded.push(agency);
        return { rows: rosters[agency] ?? [] };
      },
    } as unknown as DatabaseClient;
    const ledger = {
      ...fakeLedger(),
      read: async (_namespace: string, _kind: string, id: string) =>
        id === "unknown" ? undefined : id,
    } as unknown as SourceNameToCanonicalIdLedger;
    const data = createTransformDataContext(
      client,
      ledger,
      "org.subs",
      async (texts) => {
        asked.push([...texts]);
        return texts.map((text) => answers[text]!);
      },
      lines,
    );
    const resolve = async (
      ...queries: [text: string, recordDate?: string | null, agency?: string][]
    ) =>
      data.resolvePersonnel(
        queries.map(([text, recordDate = null, agencyId = "a1"]) => ({
          agencyId,
          text,
          recordDate,
        })),
      );
    return { resolve, lines, asked, loaded };
  }

  it("leaves out an officer whose job started after the record", async () => {
    const { resolve } = context({
      a1: [job("late", "p1", "John Smith", "2022-10-14")],
    });
    expect(
      await resolve(
        ["John Smith", "2021-05-06"],
        ["John Smith", "2022-10-14"],
        ["John Smith", "2022"],
        ["John Smith"],
      ),
    ).toEqual([
      [{ reason: "no-officer" }],
      ...Array(3).fill([{ agencyPersonnelId: "src:late" }]),
    ]);
  });

  it("links the job that started last by the record's date, and two people with one name to neither", async () => {
    const { resolve } = context({
      a1: [
        job("early", "p1", "John Smith", "2012-01-03"),
        job("late", "p1", "John Smith", "2022-10-14"),
        job("bob", "p2", "Robert Jones"),
        job("bobby", "p3", "Bobby Jones"),
      ],
    });
    expect(
      await resolve(
        ["John Smith", "2021-05-06"],
        ["John Smith", "2023-06-27"],
        ["Bob Jones"],
      ),
    ).toEqual([
      [{ agencyPersonnelId: "src:early" }],
      [{ agencyPersonnelId: "src:late" }],
      [{ reason: "several-officers", name: "Bob Jones" }],
    ]);
  });

  it("asks AI once about all texts that are not plain names, and gives the results in the order of the queries", async () => {
    const { resolve, asked, loaded, lines } = context(
      {
        a1: [job("smith", "p1", "Robert Smith")],
        a2: [job("jones", "p2", "Ann Jones")],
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
        ["Ann Jones (unclear)", null, "a2"],
        ["Nobody Here", null, "a2"],
        ["Ann Jones / late", null, "a2"],
      ),
    ).toEqual([
      [
        { agencyPersonnelId: "src:smith" },
        { reason: "no-officer", name: "Mary Smith" },
      ],
      [{ agencyPersonnelId: "src:smith" }],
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

  it("logs an AI answer only when its text linked nobody in the whole run", async () => {
    const { resolve, lines } = context(
      {
        a1: [job("smith", "p1", "Robert Smith")],
        a2: [
          job("x", "p2", "Robert Smith", "2020-01-01"),
          job("y", "p3", "Bobby Smith"),
        ],
      },
      { "Bob Smith (K-9)": { type: "name", names: ["Bob Smith"] } },
    );
    await resolve(["Bob Smith (K-9)", null, "a2"], ["Bob Smith (K-9)"]);
    expect(lines).toEqual([
      "org.subs: 0 text(s) not asked because AI was not reached.",
    ]);
    await resolve(["Bob Smith (K-9)", null, "a2"]);
    expect(lines[1]).toBe(
      'org.subs: AI read "Bob Smith (K-9)" as "Bob Smith"; no officer linked.',
    );
  });

  it("says once that a record date is not a date, and then leaves nobody out by date", async () => {
    const { resolve, lines } = context({
      a1: [job("late", "p1", "John Smith", "2022-10-14")],
    });
    expect(
      await resolve(
        ["John Smith", "2023-02-30"],
        ["John Smith", "2023-02-30"],
        ["John Smith", " "],
      ),
    ).toEqual(Array(3).fill([{ agencyPersonnelId: "src:late" }]));
    expect(lines.filter((line) => line.includes("not a date"))).toEqual([
      'org.subs: the record date "2023-02-30" is not a date, so no officer is left out for starting later.',
    ]);
  });

  it("fails on an agency the database does not have", async () => {
    await expect(
      context({}).resolve(["John Smith", null, "unknown"]),
    ).rejects.toThrow(/resolves to no canonical agency/);
  });
});
