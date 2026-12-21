import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquire as courtListener } from "../../sources/com/courtlistener/www/api/acquire.js";
import { acquire as youtube } from "../../sources/com/youtube/policeactivity/acquire.js";
import { acquire as clearinghouse } from "../../sources/net/clearinghouse/api/acquire.js";
import type {
  AcquireDataContext,
  SourceAcquire,
} from "../../src/cli/transform/source-transform.js";
import { unusedServiceClients } from "../shared/services/harness.js";

const tempDirs: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true })));
});

describe("an acquire that pages the selected agencies", () => {
  it.each<[string, SourceAcquire, Record<string, string>]>([
    ["com/courtlistener/www/api", courtListener, {}],
    ["com/youtube/policeactivity", youtube, { YOUTUBE_API_KEY: "key" }],
    [
      "net/clearinghouse/api",
      clearinghouse,
      { CLEARING_HOUSE_API_TOKEN: "fixture" },
    ],
  ])(
    "%s asks every page for the same date when the run crosses midnight UTC",
    async (_source, acquire, env) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-20T23:59:59.000Z"));
      const dates: string[] = [];
      const data = {
        agencies: async ({
          selectedOn,
          cursor,
        }: {
          selectedOn: string;
          cursor?: string;
        }) => {
          dates.push(selectedOn);
          vi.setSystemTime(new Date("2026-12-21T00:00:01.000Z"));
          return {
            items: [],
            nextCursor: cursor === undefined ? "next" : undefined,
          };
        },
        agencyNamesInState: async () => [],
      } as unknown as AcquireDataContext;
      const root = await mkdtemp(path.join(tmpdir(), "selected-on-"));
      tempDirs.push(root);
      // The only answer given: YouTube's channel ID. Any other request fails.
      vi.stubGlobal("fetch", async (input: string) => {
        if (new URL(input).pathname.endsWith("/channels"))
          return new Response(JSON.stringify({ items: [{ id: "UCpa" }] }));
        throw new Error(`no request leaves this test: ${input}`);
      });
      const [settled] = await Promise.allSettled([
        acquire({
          // CourtListener is asked only for its skipped calls: none.
          clients: {
            ...unusedServiceClients(),
            courtListener: {
              skips: () => [],
            } as unknown as ReturnType<
              typeof unusedServiceClients
            >["courtListener"],
          },
          sourceDir: path.join(root, "output"),
          state: path.join(root, "state"),
          env,
          data,
          logger: { info() {} },
        }),
      ]);
      // With no agencies there is nothing to search, so the acquire ends well.
      expect(settled).toEqual({ status: "fulfilled", value: undefined });
      expect(dates).toEqual(["2026-12-20", "2026-12-20"]);
    },
  );
});
