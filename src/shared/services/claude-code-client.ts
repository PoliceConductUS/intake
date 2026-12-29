import { createHash } from "node:crypto";
import { zodProblems } from "../zod-problems.js";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { z } from "zod";
import type { CallRequest } from "../io/CallResult.js";
import {
  createServiceClientBase,
  type CallAttempt,
  type ClientDeps,
} from "./client-base.js";
import {
  inferenceClient,
  type InferenceClient,
  type StructuredAnswerInput,
} from "./inference-client.js";

const SERVICE = "claude-code";
const TIMEOUT_MS = 300_000;

/** Runs `claude` with `input` on standard input; returns what it printed. */
export type ClaudeRunner = (
  args: readonly string[],
  input: string,
) => Promise<string>;

// Claude Code uses an API key from the environment ahead of the login, so the
// key is taken out: this client always runs on the logged-in subscription.
async function runClaude(
  args: readonly string[],
  input: string,
): Promise<string> {
  const { ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ...env } = process.env;
  return new Promise((resolve, reject) => {
    const child = spawn("claude", [...args], {
      env,
      cwd: tmpdir(),
      timeout: TIMEOUT_MS,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const output: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    child.on("error", reject);
    // A failed answer is described on standard output, with a status of 1. A
    // command that could not start is described on standard error only.
    child.on("close", () =>
      resolve(
        Buffer.concat(output.length > 0 ? output : errors).toString("utf8"),
      ),
    );
    // A process that stops early closes its input; "close" reports that.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

// A logged-out status may have no auth method.
const Login = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().nullish(),
});

const Answer = z.object({
  subtype: z.string(),
  is_error: z.boolean(),
  api_error_status: z.number().nullish(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  usage: z.record(z.string(), z.unknown()).optional(),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});

// The output as `schema` reads it, or undefined when it is not JSON (an
// outage). JSON that does not fit is a changed shape of the `claude` program's
// answer: it stops the run with the zod problems (owner, 2026-12-22).
function parsed<Schema extends z.ZodType>(
  schema: Schema,
  output: string,
  what: string,
): z.infer<Schema> | undefined {
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    return undefined;
  }
  const fits = schema.safeParse(json);
  if (!fits.success)
    throw new Error(
      `${what} gave an answer of a changed shape (${zodProblems(fits.error)}).`,
    );
  return fits.data;
}

// Claude Code refuses a schema that names its JSON Schema version.
function outputSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema, ...rest } = z.toJSONSchema(schema);
  return rest;
}

export function claudeCodeRequest(
  input: StructuredAnswerInput<z.ZodType>,
): CallRequest {
  return {
    service: SERVICE,
    operation: "print",
    parameters: {
      ...(input.effort === undefined ? {} : { effort: input.effort }),
      ...(input.runId === undefined ? {} : { runId: input.runId }),
      outputSchema: outputSchema(input.schema),
    },
    prompt: input.prompt,
    inputs: [
      {
        name: input.inputName,
        sha256: createHash("sha256").update(input.text).digest("hex"),
      },
    ],
  };
}

/**
 * Answers from Claude through the `claude` program and the subscription it is
 * logged in to. Claude gets the prompt and the text, and no tools, settings or
 * project files: the text can come from any web page.
 */
export function createClaudeCodeClient(
  deps: ClientDeps & { runClaude?: ClaudeRunner },
): InferenceClient {
  const run = deps.runClaude ?? runClaude;
  const base = createServiceClientBase({
    ...deps,
    service: SERVICE,
    check: async () => {
      let output: string;
      try {
        output = await run(["auth", "status"], "");
      } catch (error) {
        return { ok: false, reason: `claude cannot be run (${String(error)})` };
      }
      // Output that is not JSON is a changed shape too: only a JSON status
      // can say "logged out" (owner, 2026-12-22).
      const login = parsed(Login, output, "claude auth status");
      if (login === undefined)
        throw new Error(
          "claude auth status gave an answer of a changed shape (not JSON).",
        );
      return login.loggedIn && login.authMethod === "claude.ai"
        ? { ok: true }
        : {
            ok: false,
            reason:
              "claude is not logged in to a Claude subscription; run `claude auth login`",
          };
    },
    // The login still answers at a usage limit, so it cannot show that Claude
    // is up. Every later text would fail too.
    recheck: async () => ({ ok: false, reason: "claude stopped answering" }),
  });

  async function ask(
    input: StructuredAnswerInput<z.ZodType>,
  ): Promise<CallAttempt> {
    const requestedModel = input.model;
    const output = await run(
      [
        "--print",
        "--model",
        input.model,
        ...(input.effort === undefined ? [] : ["--effort", input.effort]),
        "--safe-mode",
        "--tools",
        "",
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--disable-slash-commands",
        "--no-session-persistence",
        "--output-format",
        "json",
        "--json-schema",
        JSON.stringify(outputSchema(input.schema)),
        "--system-prompt",
        input.prompt,
      ],
      input.text,
    );
    const answer = parsed(Answer, output, "claude");
    if (answer === undefined)
      return {
        kind: "outage",
        requestedModel,
        message: `claude gave no answer that can be read: ${output.trim().slice(0, 300)}`,
      };
    const models = Object.keys(answer.modelUsage ?? {});
    const model = models.includes(input.model) ? input.model : models[0];
    const facts = {
      requestedModel,
      ...(model === undefined ? {} : { model }),
      ...(answer.usage === undefined ? {} : { usage: answer.usage }),
    };
    if (answer.is_error) {
      const message = `claude stopped with ${answer.api_error_status ?? answer.subtype}: ${answer.result ?? ""}`;
      // These two are about the one text: no answer fitted the schema, or the
      // text itself was refused (too long). Every other error, such as a usage
      // limit or an overload, is the service's.
      return answer.subtype === "error_max_structured_output_retries" ||
        answer.api_error_status === 400
        ? { kind: "item-failure", message, ...facts }
        : { kind: "outage", message, requestedModel };
    }
    const value = input.schema.safeParse(answer.structured_output);
    if (!value.success)
      return {
        kind: "shape-failure",
        message: `The model's answer does not fit the schema: ${zodProblems(value.error)}.`,
        ...facts,
      };
    // An answer with no model in `modelUsage` is a changed shape of the
    // program's answer, never a bad text (the design's reading of the
    // 2026-12-22 zod rule).
    if (model === undefined)
      return {
        kind: "shape-failure",
        message: "The response names no model.",
        ...facts,
      };
    return { kind: "response", response: value.data, ...facts };
  }

  return inferenceClient(base, claudeCodeRequest, ask);
}
