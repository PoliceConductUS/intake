import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCallCache } from "../../../src/cli/state/call-cache/index.js";
import {
  createPersonNameReader,
  personNameAnswers,
} from "../../../src/shared/names/person-name-reader.js";
import { ServiceUnavailableError } from "../../../src/shared/services/client-base.js";

let rootDir: string;
beforeEach(async () => {
  rootDir = await mkdtemp(path.join(tmpdir(), "person-name-"));
});
afterEach(() => rm(rootDir, { recursive: true, force: true }));

type Reply = { answers: unknown[] } | "skipped" | "failed" | "unavailable";

function run(commandId: string, reply: (texts: string[]) => Reply) {
  const asked: string[][] = [];
  const log: string[] = [];
  const read = createPersonNameReader({
    cache: createCallCache({ rootDir, namespace: "org.example/source" }),
    inference: {
      structuredAnswer: async (input: { text: string }) => {
        const texts = input.text.split("\n");
        asked.push(texts);
        const value = reply(texts);
        if (value === "unavailable")
          throw new ServiceUnavailableError("claude-code", "not logged in");
        if (value === "skipped")
          return { status: "skipped", service: "claude-code", retryAfter: "" };
        if (value === "failed")
          return {
            status: "failed",
            error: { kind: "item", message: "no fit" },
          };
        return {
          status: "succeeded",
          value: personNameAnswers.parse(value),
          model: "claude-opus-5-5",
        };
      },
    } as never,
    commandId,
    intakeVersion: () => "test",
    now: () => new Date("2026-12-20T00:00:00Z"),
    logger: { info: (message) => log.push(message) },
  });
  return { read, asked, log };
}

describe("createPersonNameReader", () => {
  it("saves a name and not-name, and asks about each line once", async () => {
    const first = run("one", () => ({
      answers: [
        { line: 1, type: "name", name: "Joe Longway" },
        { line: 2, type: "not-name" },
      ],
    }));
    const lines = [
      "Regional Director  Joe Longway",
      "REGIONAL DIRECTOR, Joe Longway",
      "Miller Company",
    ];
    const expected = [
      { type: "name", name: "Joe Longway" },
      { type: "name", name: "Joe Longway" },
      { type: "not-name" },
    ];
    expect(await first.read(lines)).toEqual(expected);
    expect(first.asked).toEqual([
      ["1: Regional Director Joe Longway", "2: Miller Company"],
    ]);

    const second = run("two", () => "unavailable");
    expect(await second.read(lines)).toEqual(expected);
    expect(second.asked).toEqual([]);
  });

  it.each<[string, Reply, RegExp]>([
    [
      "AI is not sure",
      { answers: [{ line: 1, type: "unknown", reason: "Could be a firm." }] },
      /Could be a firm/,
    ],
    ["AI is not logged in", "unavailable", /AI not reached/],
    ["AI is down", "skipped", /AI not reached/],
    ["the answer does not fit the schema", "failed", /not valid/],
    ["the line has no answer", { answers: [] }, /0 answers/],
    [
      "the name is not in the line",
      { answers: [{ line: 1, type: "name", name: "Joseph Longway" }] },
      /not in the line/,
    ],
  ])(
    "is unknown, logged and asked again when %s",
    async (_when, reply, why) => {
      const first = run("one", () => reply);
      const [answer] = await first.read(["Director Joe Longway"]);
      expect(answer).toMatchObject({ type: "unknown" });
      expect(first.log).toHaveLength(1);
      expect(first.log[0]).toMatch(why);
      expect(first.log[0]).toContain("Director Joe Longway");

      const second = run("two", () => ({
        answers: [{ line: 1, type: "name", name: "Joe Longway" }],
      }));
      expect(await second.read(["Director Joe Longway"])).toEqual([
        { type: "name", name: "Joe Longway" },
      ]);
    },
  );

  it("asks about 50 lines in a call", async () => {
    const one = run("one", (texts) => ({
      answers: texts.map((_, index) => ({ line: index + 1, type: "not-name" })),
    }));
    await one.read(Array.from({ length: 120 }, (_, index) => `Firm ${index}`));
    expect(one.asked.map((texts) => texts.length)).toEqual([50, 50, 20]);
  });
});
