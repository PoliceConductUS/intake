import { callRequestFingerprint } from "../../../src/shared/io/CallResult.js";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { ServiceUnavailableError } from "../../../src/shared/services/client-base.js";
import {
  claudeCodeRequest,
  createClaudeCodeClient,
} from "../../../src/shared/services/claude-code-client.js";
import { harness } from "./harness.js";

const input = {
  model: "claude-sonnet-5-5",
  prompt: "Name the officers.",
  text: "The article.",
  inputName: "article",
  schema: z.object({ officers: z.array(z.string()) }).strict(),
  maxTokens: 4096,
};
const login = { loggedIn: true, authMethod: "claude.ai" };
const answer = (overrides: Record<string, unknown> = {}) => ({
  subtype: "success",
  is_error: false,
  structured_output: { officers: ["John Smith"] },
  usage: { output_tokens: 12 },
  modelUsage: { "claude-sonnet-5-5": {} },
  ...overrides,
});

async function client(reply: unknown, status: unknown = login) {
  const h = await harness();
  const calls: { args: readonly string[]; input: string }[] = [];
  const claude = createClaudeCodeClient({
    ...h.deps,
    maxRetries: 1,
    runClaude: async (args, text) => {
      calls.push({ args, input: text });
      const value = args[0] === "auth" ? status : reply;
      return typeof value === "string" ? value : JSON.stringify(value);
    },
  });
  return { h, claude, calls };
}

describe("claude code client", () => {
  test("answers once for the same text and keeps the answer", async () => {
    const { h, claude, calls } = await client(answer());
    const first = await claude.structuredAnswer(input);
    expect(first).toMatchObject({
      status: "succeeded",
      value: { officers: ["John Smith"] },
      model: "claude-sonnet-5-5",
    });
    await claude.structuredAnswer(input);
    expect(calls).toHaveLength(2);
    expect(calls[1].input).toBe("The article.");
    expect(await h.outcomes(claudeCodeRequest(input))).toMatchObject([
      { status: "succeeded", usage: { output_tokens: 12 } },
    ]);
  });

  test("sends no token cap on the subscription path, and the cap does not change the saved answer's key (owner: drop the cap there)", async () => {
    const { claude, calls } = await client(answer());
    await claude.structuredAnswer({ ...input, maxTokens: 8192 });
    const { args } = calls[1];
    expect(args.join(" ")).not.toMatch(/token|8192/i);
    expect(
      callRequestFingerprint(claudeCodeRequest({ ...input, maxTokens: 8192 })),
    ).toBe(callRequestFingerprint(claudeCodeRequest(input)));
  });

  test("gives Claude no tools, settings or saved session", async () => {
    const { claude, calls } = await client(answer());
    await claude.structuredAnswer(input);
    const { args } = calls[1];
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(
      JSON.parse(args[args.indexOf("--json-schema") + 1]),
    ).not.toHaveProperty("$schema");
    expect(args).toEqual(
      expect.arrayContaining([
        "--safe-mode",
        "--strict-mcp-config",
        "--no-session-persistence",
      ]),
    );
  });

  test.each([
    ["logged out", { loggedIn: false, authMethod: "none" }],
    ["an API key", { loggedIn: true, authMethod: "api_key" }],
  ])("asks nothing with %s", async (_name, status) => {
    const { claude, calls } = await client(answer(), status);
    await expect(claude.structuredAnswer(input)).rejects.toThrow(
      /claude is not logged in to a Claude subscription/,
    );
    expect(calls).toHaveLength(1);
  });

  test("stops the run when claude auth status prints something that is not JSON (owner, 2026-12-22)", async () => {
    const { claude, calls } = await client(answer(), "not JSON");
    const error = await claude.structuredAnswer(input).catch((e) => e);
    expect(error).not.toBeInstanceOf(ServiceUnavailableError);
    expect(String(error)).toMatch(
      /claude auth status gave an answer of a changed shape \(not JSON\)/,
    );
    expect(calls).toHaveLength(1);
  });

  test.each([
    [
      "a usage limit",
      { is_error: true, api_error_status: 429, result: "limit" },
    ],
    ["an error with no status", { is_error: true, result: "stopped" }],
  ])("stops asking after %s and tries again later", async (_name, failure) => {
    const { h, claude, calls } = await client(answer(failure));
    expect(await claude.structuredAnswer(input)).toMatchObject({
      status: "skipped",
    });
    expect(
      await claude.structuredAnswer({ ...input, text: "Another article." }),
    ).toMatchObject({ status: "skipped" });
    expect(calls).toHaveLength(3);
    expect(await h.outcomes(claudeCodeRequest(input))).toMatchObject([
      { status: "failed", retryAfter: expect.any(String) },
    ]);
  });

  test.each([
    ["with no models", { modelUsage: {} }],
    ["with no modelUsage", { modelUsage: undefined }],
  ])(
    "gives a changed-shape failure for an answer %s (the design's reading of the 2026-12-22 zod rule)",
    async (_name, failure) => {
      const { claude } = await client(answer(failure));
      expect(await claude.structuredAnswer(input)).toMatchObject({
        status: "failed",
        error: { kind: "shape", message: "The response names no model." },
      });
    },
  );

  test.each([
    ["does not fit the schema", { structured_output: { officers: [1] } }],
    ["is missing", { structured_output: undefined }],
  ])(
    "gives a changed-shape failure when its answer %s (owner, 2026-12-22)",
    async (_name, failure) => {
      const { claude } = await client(answer(failure));
      const result = await claude.structuredAnswer(input);
      expect(result).toMatchObject({
        status: "failed",
        error: { kind: "shape" },
      });
      expect(result.status === "failed" && result.error.message).toMatch(
        /^The model's answer does not fit the schema: /,
      );
      expect(claude.skips()).toEqual([]);
    },
  );

  test.each([
    [
      "never fitted the schema",
      { is_error: true, subtype: "error_max_structured_output_retries" },
    ],
    ["is a refusal of the text", { is_error: true, api_error_status: 400 }],
  ])("fails one text when its answer %s", async (_name, failure) => {
    const { claude } = await client(answer(failure));
    expect(await claude.structuredAnswer(input)).toMatchObject({
      status: "failed",
      error: { kind: "item" },
    });
    expect(claude.skips()).toEqual([]);
  });

  test("treats output that is not JSON as an outage", async () => {
    const { claude } = await client("not JSON");
    expect(await claude.structuredAnswer(input)).toMatchObject({
      status: "skipped",
    });
  });

  test("stops with the zod problems on JSON output that does not fit the claude answer shape (owner, 2026-12-22)", async () => {
    const { claude } = await client({ subtype: 7, is_error: false });
    await expect(claude.structuredAnswer(input)).rejects.toThrow(
      /^claude gave an answer of a changed shape \(subtype: /,
    );
  });

  test("stops with the zod problems on a login status of a changed shape (owner, 2026-12-22)", async () => {
    const { claude } = await client(answer(), { loggedIn: "yes" });
    await expect(claude.structuredAnswer(input)).rejects.toThrow(
      /^claude auth status gave an answer of a changed shape \(loggedIn: /,
    );
  });
});
