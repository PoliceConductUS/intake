import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  acquire,
  isNoResults,
} from "../../../../../sources/net/clearinghouse/api/acquire.js";
import type { AcquireAgencyRecord } from "../../../../../src/cli/transform/source-transform.js";
import { unusedServiceClients } from "../../../../shared/services/harness.js";

// The Clearinghouse API returns HTTP 400 with a `["No results for {...}"]` body
// for a zero-match search — a normal empty result, not a failure. Independent
// oracle: the literal shape observed from the live API.
describe("isNoResults", () => {
  it("recognizes the API's no-results 400 shape", () => {
    expect(
      isNoResults(400, [
        "No results for {'text': 'Spring Valley Police Department', 'state': '5859', 'case_type': '5039'}",
      ]),
    ).toBe(true);
  });

  it("is false for a 400 that is a real error, not a no-results marker", () => {
    expect(isNoResults(400, { detail: "Invalid state id." })).toBe(false);
    expect(isNoResults(400, ["Some other message"])).toBe(false);
  });

  it("is false for non-400 statuses even with a no-results-shaped body", () => {
    expect(isNoResults(200, ["No results for {...}"])).toBe(false);
    expect(isNoResults(429, ["No results for {...}"])).toBe(false);
  });
});

describe("net/clearinghouse/api acquire", () => {
  const tempDirs: string[] = [];
  afterEach(async () => {
    vi.unstubAllGlobals();
    await Promise.all(
      tempDirs.splice(0).map((d) => rm(d, { recursive: true })),
    );
  });

  function agency(
    agencyId: string,
    name: string,
    state: string,
  ): AcquireAgencyRecord {
    return {
      agencyId,
      name,
      state,
      county: null,
      earliestStart: null,
      alternateNames: [],
      place: null,
    };
  }

  // Illinois is state 5826 and Missouri 5837 in the Clearinghouse API.
  function stubFetch(
    search: (url: URL) => unknown = () => ({ results: [], next: null }),
    dockets: unknown = [],
  ) {
    const requests: URL[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      return Response.json(
        url.pathname.endsWith("/dockets/") ? dockets : search(url),
      );
    });
    return requests;
  }

  async function run(agencies: AcquireAgencyRecord[]) {
    const sourceDir = await mkdtemp(path.join(tmpdir(), "clearinghouse-acq-"));
    tempDirs.push(sourceDir);
    const logs: string[] = [];
    const result = acquire({
      clients: unusedServiceClients(),
      sourceDir,
      state: sourceDir,
      env: { CLEARING_HOUSE_API_TOKEN: "fixture" },
      data: {
        agencies: async () => ({ items: agencies }),
        agencyNamesInState: async () => [],
      },
      logger: { info: (message) => logs.push(message) },
    });
    return { sourceDir, logs, result };
  }

  it("throws naming the ID of an agency with a blank name, and makes no request for a later agency", async () => {
    const requests = stubFetch();
    const { result } = await run([
      agency("a-1", "Austin Police Department", "TX"),
      agency("a-2", "  ", "TX"),
      agency("a-3", "Dallas Police Department", "TX"),
    ]);
    await expect(result).rejects.toThrow(
      "net/clearinghouse/api: agency a-2 has a blank name.",
    );
    expect(requests.map((url) => url.searchParams.get("text"))).toEqual([
      "Austin Police Department",
    ]);
  });

  it("throws naming the ID of an agency whose state the Clearinghouse has no ID for, and makes no request for a later agency", async () => {
    const requests = stubFetch();
    const { result } = await run([
      agency("a-1", "Austin Police Department", "TX"),
      agency("a-2", "Example Police Department", "ZZ"),
      agency("a-3", "Dallas Police Department", "TX"),
    ]);
    await expect(result).rejects.toThrow(
      'net/clearinghouse/api: agency a-2 has a state the Clearinghouse has no ID for: "ZZ".',
    );
    expect(requests.map((url) => url.searchParams.get("text"))).toEqual([
      "Austin Police Department",
    ]);
  });

  it("writes one file for each of two agencies that share a name, named by the agency's source ID", async () => {
    stubFetch((url) => ({
      results: [
        { id: url.searchParams.get("state") === "5826" ? 11 : 22, name: "x" },
      ],
      next: null,
    }));
    const { sourceDir, result } = await run([
      agency("sa-il", "Springfield Police Department", "IL"),
      agency("sa/mo", "Springfield Police Department", "MO"),
    ]);
    await result;

    expect(
      (await readdir(sourceDir))
        .filter((f) => f.endsWith(".cases.json"))
        .sort(),
    ).toEqual(["sa%2Fmo.cases.json", "sa-il.cases.json"]);
    const file = async (name: string) =>
      JSON.parse(await readFile(path.join(sourceDir, name), "utf8"));
    const illinois = await file("sa-il.cases.json");
    expect(illinois.agency).toEqual({
      id: "sa-il",
      name: "Springfield Police Department",
      state: "IL",
    });
    expect(illinois.cases.map((c: { id: number }) => c.id)).toEqual([11]);
    const missouri = await file("sa%2Fmo.cases.json");
    expect(missouri.agency).toEqual({
      id: "sa/mo",
      name: "Springfield Police Department",
      state: "MO",
    });
    expect(missouri.cases.map((c: { id: number }) => c.id)).toEqual([22]);
  });

  it("stops at once on a search response with no list of results, and asks nothing for the next agency", async () => {
    const requests = stubFetch(() => ({ detail: "unexpected" }));
    const { sourceDir, result } = await run([
      agency("a-1", "Austin Police Department", "TX"),
      agency("a-2", "Dallas Police Department", "TX"),
    ]);
    const error = await result.then(
      () => undefined,
      (thrown: Error) => thrown,
    );
    expect(error?.message).toBe(
      `clearinghouse: ${requests[0]} has no list of results.`,
    );
    expect(requests.map((url) => url.searchParams.get("text"))).toEqual([
      "Austin Police Department",
    ]);
    expect(
      (await readdir(sourceDir)).filter((f) => f.endsWith(".cases.json")),
    ).toEqual([]);
  });

  it("stops at once when the call log cannot be written, and asks nothing for the next agency", async () => {
    const requests = stubFetch();
    const sourceDir = await mkdtemp(path.join(tmpdir(), "clearinghouse-acq-"));
    tempDirs.push(sourceDir);
    // A folder where the call log goes makes every write of the log fail.
    await mkdir(path.join(sourceDir, ".api-calls.jsonl"));
    const result = acquire({
      clients: unusedServiceClients(),
      sourceDir,
      state: sourceDir,
      env: { CLEARING_HOUSE_API_TOKEN: "fixture" },
      data: {
        agencies: async () => ({
          items: [
            agency("a-1", "Austin Police Department", "TX"),
            agency("a-2", "Dallas Police Department", "TX"),
          ],
        }),
        agencyNamesInState: async () => [],
      },
    });
    await expect(result).rejects.toThrow(/EISDIR/);
    expect(requests).toHaveLength(1);
  });

  it("fails the acquire at its end, naming an agency whose search call failed, and still searches and writes the next agency", async () => {
    const requests: URL[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      if (url.searchParams.get("text") === "Austin Police Department")
        return Response.json({ detail: "x".repeat(300) }, { status: 403 });
      return Response.json({ results: [], next: null });
    });
    const { sourceDir, logs, result } = await run([
      agency("a-1", "Austin Police Department", "TX"),
      agency("a-2", "Dallas Police Department", "TX"),
    ]);
    const thrown = await result.then(
      () => undefined,
      (failure: Error) => failure,
    );
    const body = `${JSON.stringify({ detail: "x".repeat(300) }).slice(0, 200)}…`;
    const error = `clearinghouse: 403 for ${requests[0]}: ${body}`;
    expect(thrown?.message).toBe(
      `net/clearinghouse/api: 1 agency search(es) failed, so those agencies have no cases file. Running the acquire again searches every agency:\nAustin Police Department (a-1): ${error}`,
    );
    expect(
      (await readdir(sourceDir)).filter((f) => f.endsWith(".cases.json")),
    ).toEqual(["a-2.cases.json"]);
    expect(logs).toContain(
      `clearinghouse: Austin Police Department (a-1) — search failed (${error}).`,
    );
    expect(logs.at(-1)).toContain("1 failed.");
  });

  it.each([
    ["leaves the API", () => "https://untrusted.example/page/2"],
    ["repeats", (url: string) => url],
  ])(
    "fails only the search of an agency whose next page link %s; the others run and the acquire fails at its end (owner, 2026-12-22)",
    async (_kind, next) => {
      const requests: URL[] = [];
      vi.stubGlobal("fetch", async (input: string) => {
        const url = new URL(input);
        requests.push(url);
        return Response.json(
          url.searchParams.get("text") === "Austin Police Department"
            ? { results: [], next: next(input) }
            : { results: [], next: null },
        );
      });
      const { sourceDir, result } = await run([
        agency("a-1", "Austin Police Department", "TX"),
        agency("a-2", "Dallas Police Department", "TX"),
      ]);
      const thrown = await result.then(
        () => undefined,
        (failure: Error) => failure,
      );
      expect(thrown?.message).toBe(
        `net/clearinghouse/api: 1 agency search(es) failed, so those agencies have no cases file. Running the acquire again searches every agency:\nAustin Police Department (a-1): clearinghouse: ${requests[0]} gives an unusable next page: ${next(requests[0]!.href)}`,
      );
      // The bad link is never asked for: one request for each agency.
      expect(requests.map((url) => url.searchParams.get("text"))).toEqual([
        "Austin Police Department",
        "Dallas Police Department",
      ]);
      expect(
        (await readdir(sourceDir)).filter((f) => f.endsWith(".cases.json")),
      ).toEqual(["a-2.cases.json"]);
    },
  );

  it.each([
    ["an ID that is an object", { id: { n: 7 }, name: "Odd v. Austin" }],
    ["an ID that is true", { id: true, name: "Odd v. Austin" }],
  ])(
    "fails only the search of an agency whose results do not fit the expected shape (%s); the others run and the acquire fails at its end (owner, 2026-12-22)",
    async (_kind, odd) => {
      const requests: URL[] = [];
      vi.stubGlobal("fetch", async (input: string) => {
        const url = new URL(input);
        requests.push(url);
        return Response.json(
          url.searchParams.get("text") === "Austin Police Department"
            ? { results: [{ id: 5, name: "Good v. Austin" }, odd], next: null }
            : { results: [], next: null },
        );
      });
      const { sourceDir, result } = await run([
        agency("a-1", "Austin Police Department", "TX"),
        agency("a-2", "Dallas Police Department", "TX"),
      ]);
      const thrown = await result.then(
        () => undefined,
        (failure: Error) => failure,
      );
      expect(thrown?.message).toMatch(
        new RegExp(
          `\\nAustin Police Department \\(a-1\\): clearinghouse: the search answer for ${requests[0]!.href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} does not have the expected shape \\(.+\\)\\.$`,
        ),
      );
      // No dockets are asked for the agency whose search failed.
      expect(requests.some((url) => url.pathname.includes("/dockets"))).toBe(
        false,
      );
      expect(
        (await readdir(sourceDir)).filter((f) => f.endsWith(".cases.json")),
      ).toEqual(["a-2.cases.json"]);
    },
  );

  it("fails only the search of an agency whose results have a case with no ID; the others run and the acquire fails at its end (owner, 2026-12-22)", async () => {
    const requests: URL[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      return Response.json(
        url.searchParams.get("text") === "Austin Police Department"
          ? { results: [{ name: "No ID v. Austin" }], next: null }
          : { results: [], next: null },
      );
    });
    const { sourceDir, result } = await run([
      agency("a-1", "Austin Police Department", "TX"),
      agency("a-2", "Dallas Police Department", "TX"),
    ]);
    const thrown = await result.then(
      () => undefined,
      (failure: Error) => failure,
    );
    expect(thrown?.message).toBe(
      `net/clearinghouse/api: 1 agency search(es) failed, so those agencies have no cases file. Running the acquire again searches every agency:\nAustin Police Department (a-1): clearinghouse: ${requests[0]} has a case with no ID: {"name":"No ID v. Austin"}.`,
    );
    expect(
      (await readdir(sourceDir)).filter((f) => f.endsWith(".cases.json")),
    ).toEqual(["a-2.cases.json"]);
  });

  it("counts a search answer whose body cannot be read as a failed call, and goes on to the next agency", async () => {
    const requests: URL[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      requests.push(url);
      if (url.searchParams.get("text") === "Austin Police Department")
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error("connection dropped"));
            },
          }),
        );
      return Response.json({ results: [], next: null });
    });
    const { sourceDir, result } = await run([
      agency("a-1", "Austin Police Department", "TX"),
      agency("a-2", "Dallas Police Department", "TX"),
    ]);
    const thrown = await result.then(
      () => undefined,
      (failure: Error) => failure,
    );
    expect(thrown?.message).toBe(
      `net/clearinghouse/api: 1 agency search(es) failed, so those agencies have no cases file. Running the acquire again searches every agency:\nAustin Police Department (a-1): clearinghouse: no answer for ${requests[0]}: connection dropped`,
    );
    expect(
      (await readdir(sourceDir)).filter((f) => f.endsWith(".cases.json")),
    ).toEqual(["a-2.cases.json"]);
  });

  it.each([
    [
      "search results with a result that is not an object",
      () => ({ results: [5], next: null }),
      [],
      (requests: URL[]) =>
        `clearinghouse: ${requests[0]} has a result that is not an object: 5.`,
    ],
    [
      "a list of dockets with a result that is not an object",
      () => ({ results: [{ id: 7 }], next: null }),
      [{ id: 1 }, "x"],
      (requests: URL[]) =>
        `clearinghouse: ${requests[1]} has a result that is not an object: "x".`,
    ],
  ])(
    "stops at once on %s, naming the URL",
    async (_kind, search, dockets, message) => {
      const requests = stubFetch(search, dockets);
      const { result } = await run([
        agency("a-1", "Austin Police Department", "TX"),
      ]);
      const thrown = await result.then(
        () => undefined,
        (failure: Error) => failure,
      );
      expect(thrown?.message).toBe(message(requests));
    },
  );

  it.each([
    ["a string", "just text", "is not a JSON object"],
    ["a list", [{ id: 1 }], "is a JSON list, not an object"],
  ])(
    "stops at once on a 200 answer whose JSON is %s, not an object, naming the URL",
    async (_kind, answer, what) => {
      const requests = stubFetch(() => answer);
      const { result } = await run([
        agency("a-1", "Austin Police Department", "TX"),
        agency("a-2", "Dallas Police Department", "TX"),
      ]);
      const thrown = await result.then(
        () => undefined,
        (failure: Error) => failure,
      );
      expect(thrown?.message).toBe(
        what === "is not a JSON object"
          ? `clearinghouse: 200 for ${requests[0]} is not a JSON object.`
          : `clearinghouse: the search answer for ${requests[0]} is a JSON list, not an object.`,
      );
      expect(requests).toHaveLength(1);
    },
  );
});
