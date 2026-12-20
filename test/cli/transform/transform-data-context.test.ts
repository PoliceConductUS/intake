import { describe, it, expect } from "vitest";
import { createTransformDataContext } from "../../../src/cli/transform/personnel-resolver.js";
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
  const job = (id: string, start_date: string | null, last_name = "Smith") => ({
    personnel: { first_name: "John", last_name },
    agency_personnel: { id, start_date },
  });
  async function resolve(rows: unknown[], startedBy?: string) {
    const client = {
      query: async () => ({ rows }),
    } as unknown as DatabaseClient;
    const ledger = {
      ...fakeLedger(),
      read: async () => "agency-1",
    } as unknown as SourceNameToCanonicalIdLedger;
    const data = createTransformDataContext(client, ledger, "org.subs");
    return data.resolvePersonnel({
      agencyId: "a1",
      personnelName: "John Smith",
      startedBy,
    });
  }

  it("does not match a job that started after the given date", async () => {
    expect(await resolve([job("late", "2022-10-14")], "2021-05-06")).toBeNull();
  });

  it.each([
    ["before the given date", "2021-05-05"],
    ["on the given date", "2021-05-06"],
    ["on an unknown date", null],
  ])("matches a job that started %s", async (_when, start) => {
    expect(await resolve([job("job", start)], "2021-05-06")).toEqual({
      agencyPersonnelId: "src:job",
    });
  });

  it("matches the job that had started when two people share the name", async () => {
    const rows = [job("late", "2022-10-14"), job("early", "2012-01-03")];
    expect(await resolve(rows, "2021-05-06")).toEqual({
      agencyPersonnelId: "src:early",
    });
    expect(await resolve(rows, "2023-06-27")).toBeNull();
  });

  it("ignores start dates when no date is given", async () => {
    expect(await resolve([job("late", "2022-10-14")])).toEqual({
      agencyPersonnelId: "src:late",
    });
  });
});
