import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCallCache } from "../../../src/cli/state/call-cache/index.js";
import {
  createPersonNameReader,
  personNameAnswers,
} from "../../../src/shared/names/person-name-reader.js";
import type {
  CallOutcome,
  CallRequest,
} from "../../../src/shared/io/CallResult.js";
import {
  ServiceUnavailableError,
  type CallCache,
} from "../../../src/shared/services/client-base.js";

let rootDir: string;
beforeEach(async () => {
  rootDir = await mkdtemp(path.join(tmpdir(), "person-name-"));
});
afterEach(() => rm(rootDir, { recursive: true, force: true }));

type Reply =
  { answers: unknown[] } | "skipped" | "failed" | "misfit" | "unavailable";

function run(
  commandId: string,
  reply: (texts: string[]) => Reply,
  cache: CallCache = createCallCache({
    rootDir,
    namespace: "org.example/source",
  }),
) {
  const asked: string[][] = [];
  const log: string[] = [];
  const read = createPersonNameReader({
    cache,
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
            error: { kind: "item", message: "HTTP 400 from Anthropic: no fit" },
          };
        if (value === "misfit")
          return {
            status: "failed",
            error: {
              kind: "shape",
              message:
                "The model's answer does not fit the schema: answers.0.type: Invalid input.",
            },
          };
        return {
          status: "succeeded",
          value: personNameAnswers.parse(value),
          model: "claude-opus-5-5",
        };
      },
    } as never,
    namespace: "org.example/source",
    commandId,
    intakeVersion: () => "test",
    now: () => new Date("2026-12-20T00:00:00Z"),
    logger: { info: (message) => log.push(message) },
  });
  return { read, asked, log };
}

const notNames = (texts: string[]) => ({
  answers: texts.map((_, index) => ({ line: index + 1, type: "not-name" })),
});
const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `Firm ${index}`);

describe("createPersonNameReader", () => {
  it("stops on a saved answer it cannot read, naming the source and the text's hash", async () => {
    const cache = createCallCache({ rootDir, namespace: "org.example/source" });
    const requests: CallRequest[] = [];
    const recording = {
      ...cache,
      appendOutcome: (request: CallRequest, outcome: CallOutcome) => {
        requests.push(request);
        return cache.appendOutcome(request, outcome);
      },
    };
    await run("c1", notNames, recording).read(["Smith & Jones LLC"]);
    const [request] = requests;
    const envelope = await cache.readCallResult(request!);
    await cache.appendOutcome(request!, {
      ...envelope!.spec.outcomes[0]!,
      response: { type: "nonsense" },
    });
    await expect(
      run("c2", notNames).read(["Smith & Jones LLC"]),
    ).rejects.toThrow(
      /^org\.example\/source: the saved AI answer about the text with SHA-256 [0-9a-f]{64} cannot be read \(.+\)\.$/,
    );
  });

  it("saves names and not-name, and asks about each text once", async () => {
    const first = run("one", () => ({
      answers: [
        { line: 1, type: "name", names: ["Joe Longway"] },
        { line: 2, type: "not-name" },
        { line: 3, type: "name", names: ["Robert Smith", "Mary Smith"] },
      ],
    }));
    const texts = [
      "Regional Director  Joe Longway",
      "REGIONAL DIRECTOR Joe Longway",
      "Miller Company",
      "Robert and Mary Smith",
    ];
    const expected = [
      { type: "name", names: ["Joe Longway"] },
      { type: "name", names: ["Joe Longway"] },
      { type: "not-name" },
      { type: "name", names: ["Robert Smith", "Mary Smith"] },
    ];
    expect(await first.read(texts)).toEqual(expected);
    expect(first.asked).toEqual([
      [
        "1: Regional Director Joe Longway",
        "2: Miller Company",
        "3: Robert and Mary Smith",
      ],
    ]);

    const second = run("two", () => "unavailable");
    expect(await second.read(texts)).toEqual(expected);
    expect(second.asked).toEqual([]);
  });

  it.each<[string, Reply, string, RegExp]>([
    [
      "AI is not sure",
      { answers: [{ line: 1, type: "unknown", reason: "Could be a firm." }] },
      "unknown",
      /Could be a firm/,
    ],
    ["AI is not logged in", "unavailable", "ai-not-reached", /not logged in/],
    ["AI is down", "skipped", "ai-not-reached", /stopped answering/],
    ["Claude rejects the text", "failed", "unknown", /no fit/],
    ["the text has no answer", { answers: [] }, "unknown", /0 answers/],
    [
      "the text has two answers",
      {
        answers: [
          { line: 1, type: "not-name" },
          { line: 1, type: "not-name" },
        ],
      },
      "unknown",
      /2 answers/,
    ],
    [
      "a name is not in the text",
      {
        answers: [
          { line: 1, type: "name", names: ["Joe Longway", "Joseph Longway"] },
        ],
      },
      "unknown",
      /not in the text: Joseph Longway/,
    ],
  ])("is logged and asked again when %s", async (_when, reply, type, why) => {
    const first = run("one", () => reply);
    const [answer] = await first.read(["Director Joe Longway"]);
    expect(answer).toMatchObject({ type });
    expect(first.log).toHaveLength(1);
    expect(first.log[0]).toMatch(why);
    expect(first.log[0]).toContain("Director Joe Longway");

    const second = run("two", () => ({
      answers: [{ line: 1, type: "name", names: ["Joe Longway"] }],
    }));
    expect(await second.read(["Director Joe Longway"])).toEqual([
      { type: "name", names: ["Joe Longway"] },
    ]);
  });

  it("stops when Claude's answer gives a line number outside the batch: a changed shape (the design's reading of the 2026-12-22 zod rule)", async () => {
    const one = run("one", () => ({
      answers: [
        { line: 1, type: "not-name" },
        { line: 3, type: "not-name" },
      ],
    }));
    await expect(one.read(["Miller Company"])).rejects.toThrow(
      "org.example/source: Claude's person-name answer has a changed shape, so the run stops: it gives line 3, outside the batch of 1.",
    );
  });

  it("stops with the zod problems when Claude's answer does not fit the schema, asking no halves (owner, 2026-12-22)", async () => {
    const one = run("one", () => "misfit");
    await expect(
      one.read(["Director Joe Longway", "Miller Company"]),
    ).rejects.toThrow(
      `org.example/source: Claude's person-name answer has a changed shape, so the run stops: The model's answer does not fit the schema: answers.0.type: Invalid input.`,
    );
    expect(one.asked).toHaveLength(1);
  });

  it("takes the words of a name in any order", async () => {
    const one = run("one", () => ({
      answers: [{ line: 1, type: "name", names: ["Steven Nix"] }],
    }));
    expect(await one.read(["Nix Steven"])).toEqual([
      { type: "name", names: ["Steven Nix"] },
    ]);
  });

  it("asks about 50 texts in a call", async () => {
    const one = run("one", notNames);
    await one.read(numbered(120));
    expect(one.asked.map((texts) => texts.length)).toEqual([50, 50, 20]);
  });

  it("asks a failed batch again in halves, so one bad text loses no other", async () => {
    const one = run("one", (texts) =>
      texts.some((text) => text.endsWith("Firm 7"))
        ? "failed"
        : notNames(texts),
    );
    const answers = await one.read(numbered(50));
    expect(answers.filter(({ type }) => type === "not-name")).toHaveLength(49);
    expect(answers[7]).toEqual({
      type: "unknown",
      reason: "HTTP 400 from Anthropic: no fit",
    });
    // 50, then both halves at each step down to the one text.
    expect(one.asked.map((texts) => texts.length)).toEqual([
      50, 25, 13, 7, 6, 3, 2, 1, 1, 1, 3, 12, 25,
    ]);
    expect(one.log).toHaveLength(1);
  });

  it("asks nothing more after AI stops answering", async () => {
    let calls = 0;
    const one = run("one", (texts) =>
      (calls += 1) === 1 ? notNames(texts) : "skipped",
    );
    const answers = await one.read(numbered(120));
    expect(one.asked).toHaveLength(2);
    expect(
      answers.filter(({ type }) => type === "ai-not-reached"),
    ).toHaveLength(70);
    await one.read(["Another Firm"]);
    expect(one.asked).toHaveLength(2);
  });
});
