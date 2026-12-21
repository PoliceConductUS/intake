import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { acquire as clearinghouse } from "../../sources/net/clearinghouse/api/acquire.js";
import { unusedServiceClients } from "../shared/services/harness.js";

it.each([
  {
    acquire: clearinghouse,
    origin: "https://clearinghouse.net",
    key: "CLEARING_HOUSE_API_TOKEN",
  },
])(
  "keeps authenticated pagination on $origin",
  async ({ acquire, origin, key }) => {
    const dir = await mkdtemp(path.join(tmpdir(), "api-pagination-"));
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({ results: [], next: origin + "/?page=2" }),
      )
      .mockResolvedValueOnce(
        Response.json({
          results: [],
          next: "https://untrusted.example/page/3",
        }),
      )
      .mockResolvedValue(Response.json({ results: [], next: null }));
    try {
      const lines: string[] = [];
      const run = acquire({
        logger: { info: (line) => lines.push(line) },
        clients: unusedServiceClients(),
        sourceDir: dir,
        state: dir,
        env: { [key]: "fixture" },
        data: {
          agencyNamesInState: async () => [],
          agencies: async () => ({
            items: [
              {
                agencyId: "fixture",
                name: "Example Police",
                state: "MN",
                place: null,
                county: null,
                earliestCurrentStart: null,
                earliestStart: null,
                alternateNames: [],
              },
              {
                agencyId: "next",
                name: "Next Police",
                state: "MN",
                place: null,
                county: null,
                earliestCurrentStart: null,
                earliestStart: null,
                alternateNames: [],
              },
            ],
          }),
        },
      });
      // A refused page URL is not a failed call: the acquire stops at once,
      // and the next agency gets no request (the two requests below).
      await expect(run).rejects.toThrow(
        /^Refusing an authenticated request outside the API origin\.$/,
      );
      expect(lines.filter((line) => line.includes("search failed"))).toEqual(
        [],
      );
      expect(
        fetch.mock.calls.map(([url]) => new URL(String(url)).origin),
      ).toEqual([origin, origin]);
      expect(fetch.mock.calls[1]).toEqual([
        origin + "/?page=2",
        { headers: { Authorization: "Token fixture" } },
      ]);
    } finally {
      fetch.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
