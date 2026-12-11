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
      return { rows: rowsByNormalizedName[String(values[0])] ?? [] };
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

    expect(params[0][0]).toBe("palestine police department");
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
      ["houston police department", "TX"],
      ["houston police department", null],
    ]);
  });

  it.each([
    [
      "Sanger Independent School District Police Department",
      "sanger isd police department",
    ],
    ["Harris County Constable Precinct 7", "harris co const pct 7"],
    [
      "Kaufman County Constable Precinct No. 2's Office",
      "kaufman co const pct 2",
    ],
    [
      "Hutchinson County Precinct 1 Constable's Office",
      "hutchinson co const pct 1",
    ],
  ])("looks for %s as the records write it", async (agencyName, written) => {
    const { client, params } = clientReturning({});
    const data = createTransformDataContext(client, fakeLedger(), "org.subs");
    await data.resolveAgency!({ agencyName });
    expect(params[0][0]).toBe(written);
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
