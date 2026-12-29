import { createHash } from "node:crypto";
import { zodProblems } from "../zod-problems.js";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { CallOutcome, CallRequest } from "../io/CallResult.js";
import {
  createServiceClientBase,
  retryAfterSeconds,
  ServiceUnavailableError,
  type CallAttempt,
  type ClientDeps,
  type ItemFailure,
  type ServiceClientBase,
  type ServiceSkips,
} from "./client-base.js";

export type InferenceEffort = "low" | "medium" | "high" | "xhigh" | "max";

export type StructuredAnswerInput<Schema extends z.ZodType> = {
  model: string;
  prompt: string;
  text: string;
  inputName: string;
  schema: Schema;
  maxTokens: number;
  effort?: InferenceEffort;
  /** Part of the request: a call with a new value is never answered from the cache. */
  runId?: string;
};

export type InferenceResult<T> =
  | { status: "succeeded"; value: T; model: string; outcome: CallOutcome }
  | { status: "failed"; error: ItemFailure; outcome: CallOutcome }
  | { status: "skipped"; service: string; retryAfter: string };

export type InferenceClient = {
  structuredAnswer<Schema extends z.ZodType>(
    input: StructuredAnswerInput<Schema>,
  ): Promise<InferenceResult<z.infer<Schema>>>;
  skips(): ServiceSkips[];
};

export function structuredAnswerRequest(
  input: StructuredAnswerInput<z.ZodType>,
): CallRequest {
  return {
    service: "anthropic",
    operation: "messages",
    parameters: {
      maxTokens: input.maxTokens,
      ...(input.effort === undefined ? {} : { effort: input.effort }),
      ...(input.runId === undefined ? {} : { runId: input.runId }),
      outputSchema: zodOutputFormat(input.schema).schema,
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

function outage(
  error: unknown,
  now: Date,
  requestedModel: string,
): CallAttempt | undefined {
  if (error instanceof Anthropic.APIConnectionError)
    return {
      kind: "outage",
      requestedModel,
      message: `no answer from Anthropic (${error.message})`,
    };
  // 401 and 403 reject the key, and 402 is an account or credit error
  // (`billing_error`): none is a failure of the one text asked about.
  if (
    error instanceof Anthropic.APIError &&
    typeof error.status === "number" &&
    ([401, 402, 403, 429].includes(error.status) || error.status >= 500)
  ) {
    const seconds =
      error.headers === undefined
        ? undefined
        : retryAfterSeconds(error.headers, now);
    return {
      kind: "outage",
      requestedModel,
      message: `HTTP ${error.status} from Anthropic`,
      httpStatus: error.status,
      ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }),
    };
  }
  return undefined;
}

/** Why a check of the Anthropic API failed; throws what is not the API's. */
function checkFailure(error: unknown): string {
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  )
    return `Anthropic rejected ANTHROPIC_API_KEY (HTTP ${error.status})`;
  if (error instanceof Anthropic.APIConnectionError)
    return `no answer from Anthropic (${error.message})`;
  if (error instanceof Anthropic.APIError)
    return `HTTP ${error.status} from Anthropic`;
  throw error;
}

export function createInferenceClient(
  deps: ClientDeps & {
    readApiKey: () => string | undefined;
    fetch?: typeof fetch;
    timeoutMs?: number;
  },
): InferenceClient {
  let anthropic: Anthropic | undefined;

  const base = createServiceClientBase({
    ...deps,
    service: "anthropic",
    check: async () => {
      const apiKey = deps.readApiKey()?.trim();
      if (apiKey === undefined || apiKey === "")
        return { ok: false, reason: "ANTHROPIC_API_KEY is not set" };
      anthropic = new Anthropic({
        apiKey,
        maxRetries: 0,
        timeout: deps.timeoutMs ?? 600_000,
        ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
      });
      try {
        await anthropic.models.list({ limit: 1 });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: checkFailure(error) };
      }
    },
  });

  // The check confirms that each model asked for exists, once, before the
  // first call that names it.
  const confirmed = new Map<string, Promise<void>>();
  function confirmModel(model: string): Promise<void> {
    let confirmation = confirmed.get(model);
    if (confirmation === undefined) {
      confirmation = anthropic!.models.retrieve(model).then(
        () => undefined,
        (error: unknown) => {
          throw new ServiceUnavailableError(
            "anthropic",
            error instanceof Anthropic.NotFoundError
              ? `the model ${model} does not exist`
              : checkFailure(error),
          );
        },
      );
      confirmed.set(model, confirmation);
    }
    return confirmation;
  }

  async function ask(
    input: StructuredAnswerInput<z.ZodType>,
  ): Promise<CallAttempt> {
    await confirmModel(input.model);
    let message: Anthropic.Message;
    let requestId: string | null | undefined;
    try {
      ({ data: message, request_id: requestId } = await anthropic!.messages
        .create({
          model: input.model,
          max_tokens: input.maxTokens,
          system: input.prompt,
          messages: [{ role: "user", content: input.text }],
          output_config: {
            format: zodOutputFormat(input.schema),
            ...(input.effort === undefined ? {} : { effort: input.effort }),
          },
        })
        .withResponse());
    } catch (error) {
      const down = outage(error, deps.now(), input.model);
      if (down !== undefined) return down;
      if (error instanceof Anthropic.APIError)
        return {
          kind: "item-failure",
          requestedModel: input.model,
          message: `HTTP ${error.status} from Anthropic: ${error.message}`,
          ...(typeof error.status === "number"
            ? { httpStatus: error.status }
            : {}),
          ...(error.requestID ? { requestId: error.requestID } : {}),
        };
      throw error;
    }
    const asked = {
      httpStatus: 200,
      requestedModel: input.model,
      ...(requestId ? { requestId } : {}),
    };
    // A response that names no model is a changed shape, never a bad item
    // (the design's reading of the 2026-12-22 zod rule).
    if (typeof message.model !== "string" || message.model === "")
      return {
        kind: "shape-failure",
        message: "The response names no model.",
        ...asked,
      };
    const facts = {
      ...asked,
      model: message.model,
      ...(message.stop_reason ? { stopReason: message.stop_reason } : {}),
      usage: { ...message.usage } as Record<string, unknown>,
    };
    if (message.stop_reason !== "end_turn") {
      const category =
        message.stop_reason === "refusal" && message.stop_details?.category
          ? ` (${message.stop_details.category})`
          : "";
      return {
        kind: "item-failure",
        message: `The model stopped with ${message.stop_reason}${category} and gave no usable answer.`,
        ...facts,
      };
    }
    const text = message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    let answer: unknown;
    try {
      answer = JSON.parse(text);
    } catch {
      return {
        kind: "item-failure",
        message: "The model's answer is not JSON.",
        ...facts,
      };
    }
    const parsed = input.schema.safeParse(answer);
    if (!parsed.success)
      return {
        kind: "shape-failure",
        message: `The model's answer does not fit the schema: ${zodProblems(parsed.error)}.`,
        ...facts,
      };
    return { kind: "response", response: parsed.data, ...facts };
  }

  return inferenceClient(base, structuredAnswerRequest, ask);
}

/** An InferenceClient that asks through the cache of `base`. */
export function inferenceClient(
  base: ServiceClientBase,
  requestOf: (input: StructuredAnswerInput<z.ZodType>) => CallRequest,
  ask: (input: StructuredAnswerInput<z.ZodType>) => Promise<CallAttempt>,
): InferenceClient {
  return {
    async structuredAnswer(input) {
      const request = requestOf(input);
      const result = await base.cachedCall(request, () => ask(input));
      if (result.status !== "succeeded") return result;
      if (result.outcome.model === undefined)
        throw new Error(
          `A succeeded ${base.service} outcome does not name the model that answered.`,
        );
      // A fresh answer was checked against the schema when it was asked, so
      // an answer that does not fit here is a saved one.
      const fits = input.schema.safeParse(
        await base.jsonResponse(result.outcome),
      );
      if (!fits.success)
        throw new Error(
          `A saved ${base.service} ${request.operation} answer does not fit the schema (${zodProblems(fits.error)}).`,
        );
      return {
        status: "succeeded",
        value: fits.data,
        model: result.outcome.model,
        outcome: result.outcome,
      };
    },
    skips: () => {
      const skips = base.skips();
      return skips === undefined ? [] : [skips];
    },
  };
}
