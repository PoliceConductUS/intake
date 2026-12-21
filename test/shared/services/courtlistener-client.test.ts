import { describe, expect, test } from "vitest";
import { callRequestFingerprint } from "../../../src/shared/io/CallResult.js";
import { ServiceUnavailableError } from "../../../src/shared/services/client-base.js";
import {
  complaintSearchPhrases,
  createCourtListenerClient,
  docketEntriesRequest,
  docketIdFromUrl,
  docketPartiesRequest,
  docketRequest,
  REFRESH_ENTRIES_MS,
  searchComplaintsRequest,
} from "../../../src/shared/services/courtlistener-client.js";
import { fakeFetch, harness, type FakeAnswer } from "./harness.js";

const API = "https://www.courtlistener.com/api/rest/v4";
const CHECK = `${API}/courts/?page_size=1`;
const ENTRIES = `${API}/docket-entries/?docket=123&order_by=entry_number`;
const search = {
  names: ["Irving Police Department", "Irving Police", "Irving PD"],
  courts: ["txed", "txnd"],
  filedAfter: "2022-01-01",
};
const SEARCH = `${API}/search/?${new URLSearchParams({
  type: "rd",
  q: 'plain_text:("Irving PD" OR "Irving Police" OR "Irving Police Department") AND (description:complaint OR short_description:complaint)',
  court: "txed txnd",
  filed_after: "2022-01-01",
}).toString()}`;
const DOCKET = `${API}/dockets/123/`;
const PARTIES = `${API}/parties/?docket=123`;
const json = (body: unknown): FakeAnswer => ({
  status: 200,
  body: JSON.stringify(body),
});

function api(pages: Record<string, FakeAnswer>, check: FakeAnswer = json({})) {
  return fakeFetch((url) => {
    if (url === CHECK) return check;
    const answer = pages[url];
    if (answer === undefined) throw new Error(`Unexpected request: ${url}`);
    return answer;
  });
}

function build(
  deps: Awaited<ReturnType<typeof harness>>["deps"],
  web: ReturnType<typeof fakeFetch>,
  token: string | undefined = "secret-token",
) {
  return createCourtListenerClient({
    ...deps,
    fetch: web.fetch,
    readToken: () => token,
    maxRetries: 1,
    maxBackoffMs: 10,
    requestIntervalMs: 0,
  });
}

describe("CourtListenerClient", () => {
  test("builds requests that hold the URL and no token", () => {
    expect(searchComplaintsRequest(search)).toEqual({
      service: "courtlistener",
      operation: "search",
      url: SEARCH,
    });
    expect(docketEntriesRequest("123")).toEqual({
      service: "courtlistener",
      operation: "docket-entries",
      url: ENTRIES,
    });
    expect(docketRequest("123")).toEqual({
      service: "courtlistener",
      operation: "docket",
      url: DOCKET,
    });
    expect(docketPartiesRequest("123")).toEqual({
      service: "courtlistener",
      operation: "parties",
      url: PARTIES,
    });
    for (const request of [
      docketEntriesRequest,
      docketRequest,
      docketPartiesRequest,
    ])
      expect(() => request("123; drop")).toThrow(
        "Invalid CourtListener docket ID: 123; drop",
      );
  });

  test("stops on a complaint search with no court, so it never searches every court", () => {
    expect(() =>
      searchComplaintsRequest({
        names: ["Irving Police Department"],
        courts: [],
        filedAfter: "2015-01-01",
      }),
    ).toThrow("A CourtListener complaint search needs a court.");
  });

  test("searches the text of complaints for each spelling of a stored name without an apostrophe", () => {
    const url = new URL(
      searchComplaintsRequest({
        names: ["Polk County Sheriffs Office"],
        courts: ["flmd"],
        filedAfter: "2015-01-01",
      }).url!,
    );
    expect(url.searchParams.get("q")).toBe(
      `plain_text:("Polk County Sheriff's Office" OR "Polk County Sheriffs Office" OR "Polk County Sheriff’s Office") AND (description:complaint OR short_description:complaint)`,
    );
    expect(url.searchParams.get("type")).toBe("rd");
    expect(url.searchParams.get("court")).toBe("flmd");
    expect(url.searchParams.get("filed_after")).toBe("2015-01-01");
  });

  test("a name with two apostrophes gives three phrases, all its apostrophes changed together", () => {
    expect(
      complaintSearchPhrases(["Prince George's County Sheriff's Office"]),
    ).toEqual([
      "Prince George's County Sheriff's Office",
      "Prince Georges County Sheriffs Office",
      "Prince George’s County Sheriff’s Office",
    ]);
  });

  test("a curly apostrophe, a slash and repeated spaces are spelled like the stored name, each phrase once and sorted", () => {
    expect(
      complaintSearchPhrases([
        "Harris County Sheriff’s Office",
        "Harris County Sheriff's Office",
        "Cold Spring/Richmond  Police\\Dept.",
        "Irving PD",
      ]),
    ).toEqual([
      "Cold Spring Richmond Police Dept.",
      "Harris County Sheriff's Office",
      "Harris County Sheriffs Office",
      "Harris County Sheriff’s Office",
      "Irving PD",
    ]);
  });

  test("a double quotation mark in a name is sent as a space", () => {
    expect(complaintSearchPhrases(['The "Old" Town  Police'])).toEqual([
      "The Old Town Police",
    ]);
  });

  test("each input that decides a search's answer changes its fingerprint", () => {
    const base = callRequestFingerprint(searchComplaintsRequest(search));
    for (const changed of [
      { ...search, names: ["Irving Police Department"] },
      { ...search, courts: ["txnd"] },
      { ...search, filedAfter: "2023-01-01" },
    ])
      expect(callRequestFingerprint(searchComplaintsRequest(changed))).not.toBe(
        base,
      );
    expect(callRequestFingerprint(docketEntriesRequest("124"))).not.toBe(
      callRequestFingerprint(docketEntriesRequest("123")),
    );
  });

  test("reads a docket ID from a docket address on www.courtlistener.com only", () => {
    expect(
      docketIdFromUrl(
        "https://www.courtlistener.com/docket/68123456/doe-v-roe/",
      ),
    ).toBe("68123456");
    expect(
      docketIdFromUrl("https://www.courtlistener.com/docket/68123456/"),
    ).toBe("68123456");
    expect(
      docketIdFromUrl("https://www.courtlistener.com/opinion/68123456/x/"),
    ).toBeUndefined();
    expect(
      docketIdFromUrl("https://example.org/docket/68123456/x/"),
    ).toBeUndefined();
    expect(docketIdFromUrl("not a url")).toBeUndefined();
  });

  test("searches every page with the token, once, and stales the result when asked", async () => {
    const h = await harness();
    const second = `${API}/search/?cursor=abc&type=r`;
    const web = api({
      [SEARCH]: json({ results: [{ docket_id: 1 }], next: second }),
      [second]: json({ results: [{ docket_id: 2 }], next: null }),
    });
    const client = build(h.deps, web);

    const result = await client.searchComplaints(search, {
      refreshAfterMs: REFRESH_ENTRIES_MS,
    });
    const again = await client.searchComplaints(search, {
      refreshAfterMs: REFRESH_ENTRIES_MS,
    });

    if (result.status !== "succeeded") throw new Error(result.status);
    expect(result.results).toEqual([{ docket_id: 1 }, { docket_id: 2 }]);
    expect(again.status === "succeeded" && again.results).toEqual(
      result.results,
    );
    expect(web.calls.map((call) => call.url)).toEqual([CHECK, SEARCH, second]);
    for (const call of web.calls)
      expect(new Headers(call.init?.headers).get("authorization")).toBe(
        "Token secret-token",
      );
    // 120 days after 2026-11-17T12:00:00Z.
    expect(result.outcome.retryAfter).toBe("2027-03-17T12:00:00.000Z");
    const [stored] = await h.outcomes(searchComplaintsRequest(search));
    expect(JSON.stringify(stored)).not.toContain("secret-token");
    expect(stored.response).toEqual({
      results: [{ docket_id: 1 }, { docket_id: 2 }],
    });
  });

  test("asks again for the page that was refused, not for the whole search", async () => {
    const h = await harness();
    const page = (n: number) => `${API}/search/?cursor=${n}&type=r`;
    const refused = new Set<string>();
    const web = fakeFetch((url) => {
      if (url === CHECK) return json({});
      // Every page after the first is refused once: more refusals than retries.
      if (url !== SEARCH && !refused.has(url)) {
        refused.add(url);
        return { status: 429, headers: { "retry-after": "1" } };
      }
      const n =
        url === SEARCH ? 1 : Number(new URL(url).searchParams.get("cursor"));
      return json({
        results: [{ docket_id: n }],
        next: n < 4 ? page(n + 1) : null,
      });
    });

    const result = await build(h.deps, web).searchComplaints(search);

    expect(result.status === "succeeded" && result.results).toEqual(
      [1, 2, 3, 4].map((docket_id) => ({ docket_id })),
    );
    expect(web.calls.map((call) => call.url)).toEqual([
      CHECK,
      SEARCH,
      ...[2, 3, 4].flatMap((n) => [page(n), page(n)]),
    ]);
  });

  test("spaces its requests to stay under the account's limit a minute", async () => {
    const h = await harness();
    const at: number[] = [];
    const page = (n: number) => `${API}/search/?cursor=${n}&type=r`;
    const web = fakeFetch((url) => {
      at.push(h.deps.now().getTime());
      if (url === CHECK) return json({});
      const n = Number(new URL(url).searchParams.get("cursor"));
      return json({ results: [], next: n < 100 ? page(n + 1) : null });
    });

    await createCourtListenerClient({
      ...h.deps,
      fetch: web.fetch,
      readToken: () => "secret-token",
    }).searchComplaints(search);

    expect(at).toHaveLength(102);
    const busiestMinute = Math.max(
      ...at.map(
        (start) => at.filter((t) => t >= start && t < start + 60_000).length,
      ),
    );
    expect(busiestMinute).toBe(70);
  });

  test("lists a docket's entries", async () => {
    const h = await harness();
    const web = api({
      [ENTRIES]: json({
        results: [{ entry_number: 1, recap_documents: [] }],
        next: null,
      }),
    });

    const result = await build(h.deps, web).docketEntries("123");

    if (result.status !== "succeeded") throw new Error(result.status);
    expect(result.entries).toEqual([{ entry_number: 1, recap_documents: [] }]);
    expect(result.outcome.retryAfter).toBeUndefined();
  });

  test("REFRESH_ENTRIES_MS is 120 days", () => {
    expect(REFRESH_ENTRIES_MS).toBe(120 * 86_400_000);
  });

  test("a forced request for a docket's entries reaches CourtListener and replaces the saved answer", async () => {
    const h = await harness();
    let answers = 0;
    const web = fakeFetch((url) => {
      if (url === CHECK) return json({});
      answers += 1;
      return json({
        results: [{ entry_number: answers, recap_documents: [] }],
        next: null,
      });
    });
    const client = build(h.deps, web);

    await client.docketEntries("123", { refreshAfterMs: REFRESH_ENTRIES_MS });
    const forced = await client.docketEntries("123", {
      refreshAfterMs: REFRESH_ENTRIES_MS,
      force: true,
    });
    const after = await client.docketEntries("123", {
      refreshAfterMs: REFRESH_ENTRIES_MS,
    });

    expect(forced.status === "succeeded" && forced.entries).toEqual([
      { entry_number: 2, recap_documents: [] },
    ]);
    expect(after.status === "succeeded" && after.entries).toEqual([
      { entry_number: 2, recap_documents: [] },
    ]);
    expect(web.calls.map((call) => call.url)).toEqual([
      CHECK,
      ENTRIES,
      ENTRIES,
    ]);
  });

  test("a docket is one object, not pages", async () => {
    const h = await harness();
    const web = api({
      [DOCKET]: json({ id: 123, case_name: "Doe v. Roe", next: "x" }),
    });

    const result = await build(h.deps, web).docket("123", {
      refreshAfterMs: REFRESH_ENTRIES_MS,
    });

    if (result.status !== "succeeded") throw new Error(result.status);
    expect(result.docket).toEqual({
      id: 123,
      case_name: "Doe v. Roe",
      next: "x",
    });
    expect(result.outcome.retryAfter).toBe("2027-03-17T12:00:00.000Z");
    expect(web.calls.map((call) => call.url)).toEqual([CHECK, DOCKET]);
  });

  test("a docket answer that is not an object is that docket's failure", async () => {
    const h = await harness();
    const web = api({ [DOCKET]: { status: 200, body: "[]" } });
    expect(await build(h.deps, web).docket("123")).toMatchObject({
      status: "failed",
      error: {
        kind: "item",
        message: `CourtListener's answer for ${DOCKET} does not have the expected shape.`,
      },
    });
  });

  test.each([
    ["leaves the API", "https://example.org/next/"],
    ["repeats", PARTIES],
  ])(
    "a parties next link that %s is a failed item with its page's status, fresh and saved",
    async (_kind, next) => {
      const h = await harness();
      const web = api({
        [PARTIES]: json({ results: [{ name: "Ann Lee" }], next }),
      });
      const fresh = await build(h.deps, web).docketParties("123");
      expect(fresh).toMatchObject({
        status: "failed",
        error: {
          kind: "item",
          message: `CourtListener gave an unusable next page for ${PARTIES}: ${next}`,
        },
        outcome: { httpStatus: 200 },
      });
      // Saved by this command: a later command gets the same failure, saved.
      const saved = await build(h.nextCommand(), api({})).docketParties("123");
      expect(saved).toMatchObject({
        status: "failed",
        outcome: { httpStatus: 200 },
      });
    },
  );

  test("lists every page of a docket's parties", async () => {
    const h = await harness();
    const second = `${API}/parties/?cursor=2&docket=123`;
    const web = api({
      [PARTIES]: json({ results: [{ name: "Ann Lee" }], next: second }),
      [second]: json({ results: [{ name: "John Smith" }], next: null }),
    });

    const result = await build(h.deps, web).docketParties("123");

    if (result.status !== "succeeded") throw new Error(result.status);
    expect(result.parties).toEqual([
      { name: "Ann Lee" },
      { name: "John Smith" },
    ]);
  });

  test("a rejected token stops the command and writes no call result", async () => {
    for (const status of [401, 403]) {
      const h = await harness();
      const web = api({}, { status });
      const client = build(h.deps, web);

      const stopped = client.docketEntries("123");
      await expect(stopped).rejects.toBeInstanceOf(ServiceUnavailableError);
      await expect(stopped).rejects.toThrow(
        `courtlistener is not available: CourtListener rejected COURTLISTENER_API_TOKEN (HTTP ${status}).`,
      );
      expect(web.calls.map((call) => call.url)).toEqual([CHECK]);
      expect(await h.callResultCount()).toBe(0);
    }
  });

  test("a missing token stops the command without a request", async () => {
    const h = await harness();
    const web = api({});
    await expect(build(h.deps, web, "  ").docketEntries("123")).rejects.toThrow(
      "COURTLISTENER_API_TOKEN is not set",
    );
    expect(web.calls).toEqual([]);
  });

  test("a 404 for one docket is that docket's failure", async () => {
    const h = await harness();
    const other = `${API}/docket-entries/?docket=124&order_by=entry_number`;
    const web = api({
      [ENTRIES]: { status: 404 },
      [other]: json({ results: [], next: null }),
    });
    const client = build(h.deps, web);

    expect(await client.docketEntries("123")).toMatchObject({
      status: "failed",
      error: { kind: "item", message: `HTTP 404 for ${ENTRIES}` },
    });
    expect((await client.docketEntries("124")).status).toBe("succeeded");
  });

  test("a saved parties file that is not JSON is that case's failure, naming the address, for which the acquire makes one forced request (owner, 2026-12-21)", async () => {
    const h = await harness();
    await build(
      h.deps,
      api({ [PARTIES]: json({ results: [], next: null }) }),
    ).docketParties("123");
    const request = docketPartiesRequest("123");
    const saved = (await h.deps.cache.readCallResult(request))?.spec
      .outcomes[0];
    const bytes = await h.deps.cache.writeBinaryFile({
      bytes: Buffer.from("not json"),
      contentType: "application/json",
      extension: "json",
      origin: {
        kind: "download",
        url: PARTIES,
        retrievedAt: "2026-11-17T12:00:00.000Z",
        httpStatus: 200,
      },
    });
    const { response: _response, ...rest } = saved!;
    await h.deps.cache.appendOutcome(request, {
      ...rest,
      file: bytes.envelope.spec.sha256,
    });
    const result = await build(h.nextCommand(), api({})).docketParties("123");
    expect(result).toMatchObject({
      status: "failed",
      error: { kind: "item" },
      outcome: { status: "succeeded" },
    });
    expect(result.status === "failed" && result.error.message).toMatch(
      new RegExp(
        `^CourtListener's saved answer for ${PARTIES.replace(/[.?]/g, "\\$&")} is not JSON \\(`,
      ),
    );
  });

  test.each([
    [
      "parties",
      PARTIES,
      { results: {} },
      "results: Invalid input: expected array, received object",
    ],
    [
      "docket entries",
      ENTRIES,
      { results: [null] },
      "results.0: Invalid input: expected record, received null",
    ],
  ] as const)(
    "a saved %s answer that does not fit is that case's failure, naming the address",
    async (kind, url, response, problem) => {
      const h = await harness();
      const web = api({ [url]: json({ results: [], next: null }) });
      const ask = (client: ReturnType<typeof build>) =>
        kind === "parties"
          ? client.docketParties("123")
          : client.docketEntries("123");
      await ask(build(h.deps, web));
      const request =
        kind === "parties"
          ? docketPartiesRequest("123")
          : docketEntriesRequest("123");
      const saved = (await h.deps.cache.readCallResult(request))?.spec
        .outcomes[0];
      await h.deps.cache.appendOutcome(request, { ...saved!, response });
      const again = api({});
      expect(await ask(build(h.nextCommand(), again))).toMatchObject({
        status: "failed",
        error: {
          kind: "item",
          message: `CourtListener's saved answer for ${url} does not have the expected shape (${problem}).`,
        },
      });
      expect(again.calls).toEqual([]);
    },
  );

  // Every method, with its address, a fresh answer that can be read, and a
  // saved answer that does not fit.
  const methods = [
    {
      kind: "search",
      url: SEARCH,
      request: () => searchComplaintsRequest(search),
      ask: (client: ReturnType<typeof build>, force?: true) =>
        client.searchComplaints(search, force ? { force } : {}),
      fresh: { results: [], next: null },
      misfit: { results: "none" },
    },
    {
      kind: "docket entries",
      url: ENTRIES,
      request: () => docketEntriesRequest("123"),
      ask: (client: ReturnType<typeof build>, force?: true) =>
        client.docketEntries("123", force ? { force } : {}),
      fresh: { results: [], next: null },
      misfit: { results: [null] },
    },
    {
      kind: "parties",
      url: PARTIES,
      request: () => docketPartiesRequest("123"),
      ask: (client: ReturnType<typeof build>, force?: true) =>
        client.docketParties("123", force ? { force } : {}),
      fresh: { results: [], next: null },
      misfit: { results: {} },
    },
    {
      kind: "docket",
      url: DOCKET,
      request: () => docketRequest("123"),
      ask: (client: ReturnType<typeof build>, force?: true) =>
        client.docket("123", force ? { force } : {}),
      fresh: { id: 123, case_name: "Doe v. Roe" },
      misfit: { id: 123, case_name: 7 },
    },
  ] as const;

  test.each(methods)(
    "a saved $kind answer that is not JSON is an item failure naming the address",
    async ({ url, request, ask, fresh }) => {
      const h = await harness();
      await ask(build(h.deps, api({ [url]: json(fresh) })));
      const saved = (await h.deps.cache.readCallResult(request()))?.spec
        .outcomes[0];
      const bytes = await h.deps.cache.writeBinaryFile({
        bytes: Buffer.from("not json"),
        contentType: "application/json",
        extension: "json",
        origin: {
          kind: "download",
          url,
          retrievedAt: "2026-11-17T12:00:00.000Z",
          httpStatus: 200,
        },
      });
      const { response: _response, ...rest } = saved!;
      await h.deps.cache.appendOutcome(request(), {
        ...rest,
        file: bytes.envelope.spec.sha256,
      });
      const result = await ask(build(h.nextCommand(), api({})));
      expect(result).toMatchObject({
        status: "failed",
        error: { kind: "item" },
      });
      expect(result.status === "failed" && result.error.message).toContain(
        `CourtListener's saved answer for ${url} is not JSON (`,
      );
    },
  );

  test.each(methods)(
    "a saved $kind answer that does not fit is an item failure naming the address, so the acquire can force one request (owner, 2026-12-22)",
    async ({ url, request, ask, fresh, misfit }) => {
      const h = await harness();
      await ask(build(h.deps, api({ [url]: json(fresh) })));
      const saved = (await h.deps.cache.readCallResult(request()))?.spec
        .outcomes[0];
      await h.deps.cache.appendOutcome(request(), {
        ...saved!,
        response: misfit,
      });
      const again = api({});
      const result = await ask(build(h.nextCommand(), again));
      expect(result).toMatchObject({
        status: "failed",
        error: { kind: "item" },
      });
      expect(result.status === "failed" && result.error.message).toContain(
        `CourtListener's saved answer for ${url} does not have the expected shape (`,
      );
      expect(again.calls).toEqual([]);
    },
  );

  test.each(methods)(
    "a forced $kind request reaches CourtListener and replaces the saved answer",
    async ({ url, ask, fresh }) => {
      const h = await harness();
      const web = api({ [url]: json(fresh) });
      const client = build(h.deps, web);
      await ask(client);
      const forced = await ask(client, true);
      await ask(client);
      expect(forced.status).toBe("succeeded");
      expect(web.calls.map((call) => call.url)).toEqual([CHECK, url, url]);
    },
  );

  test("an answer without the expected shape is an item failure, not a thrown error", async () => {
    for (const body of [
      "<html>",
      JSON.stringify({ results: "none" }),
      // A page is an object; a bare JSON list is not one.
      JSON.stringify([{ entry_number: 1 }]),
    ]) {
      const h = await harness();
      const web = api({ [ENTRIES]: { status: 200, body } });
      expect(await build(h.deps, web).docketEntries("123")).toMatchObject({
        status: "failed",
        error: {
          kind: "item",
          message: `CourtListener's answer for ${ENTRIES} does not have the expected shape.`,
        },
      });
    }
  });

  test("a next page outside the API is an item failure and gets no token", async () => {
    const h = await harness();
    const web = api({
      [ENTRIES]: json({ results: [], next: "https://evil.example.org/next" }),
    });

    const result = await build(h.deps, web).docketEntries("123");

    expect(result).toMatchObject({ status: "failed", error: { kind: "item" } });
    expect(web.calls.map((call) => call.url)).toEqual([CHECK, ENTRIES]);
  });

  test("throttling that outlasts the retries skips this and later calls", async () => {
    const h = await harness();
    let checks = 0;
    const web = fakeFetch((url) =>
      url === CHECK && ++checks === 1
        ? json({})
        : { status: 429, headers: { "retry-after": "300" } },
    );
    const client = build(h.deps, web);

    const skipped = await client.docketEntries("123");
    const later = await client.searchComplaints(search);

    expect(skipped).toEqual({
      status: "skipped",
      service: "courtlistener",
      retryAfter: "2026-11-17T12:05:00.010Z",
    });
    expect(later).toEqual(skipped);
    expect(web.calls.map((call) => call.url)).toEqual([
      CHECK,
      ENTRIES,
      ENTRIES,
      CHECK,
    ]);
    expect(client.skips()).toEqual([
      {
        service: "courtlistener",
        downAt: "2026-11-17T12:00:00.010Z",
        skipped: 2,
        retryAfter: "2026-11-17T12:05:00.010Z",
      },
    ]);
  });
});
