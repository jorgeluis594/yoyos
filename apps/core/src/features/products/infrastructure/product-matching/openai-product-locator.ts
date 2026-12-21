import OpenAI from "openai";
import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import type { LocateProduct } from "@core/src/features/products/application/identify-products-in-image";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { ProductLocation } from "@core/src/features/products/domain/screenshot-reading";
import { addUsage, summarizeCall } from "@core/src/features/products/infrastructure/product-matching/call-summary";
import { locatorInstructions, locatorJsonSchema, locatorSchemaName, locatorText, parseLocatorAnswer, resizeForModel, type LocatorError } from "@core/src/features/products/infrastructure/product-matching/product-locator";
import { toDataUrl } from "@core/src/features/products/infrastructure/product-matching/product-chooser";
import { outputTokensOf, readResponsesAnswer, retryableRejection, type AnswerRejection } from "@core/src/features/products/infrastructure/product-matching/responses-answer";

export type OpenAIProductLocatorConfig = Readonly<{ client: OpenAI; model: string; timeoutMs: number; companyId: () => string }>;

/** A malformed answer is asked once more; a cut or refused one is not, and transport failures are not retried here (the event bus owns those). */
const MAX_ATTEMPTS = 2;
/** Room for the answer (about 70 tokens) with no reasoning: at the model's default effort the reasoning alone used up 400 tokens and left no answer. */
const MAX_OUTPUT_TOKENS = 1000;
/** Locating needs no reasoning: measured on live screenshots, "none" answers in about 1 s with boxes as good as higher efforts (docs/image-product-search.md). */
const REASONING_EFFORT = "none";

function failureCode(cause: unknown): LocatorError["code"] {
  const status = cause instanceof OpenAI.APIError ? cause.status : undefined;
  return cause instanceof OpenAI.APIConnectionError || cause instanceof OpenAI.APIUserAbortError || status === undefined || status === 429 || status >= 500
    ? "PRODUCT_LOCATOR_UNAVAILABLE" : "INVALID_LOCATOR_RESPONSE";
}

/** LocateProduct over the OpenAI Responses API: a strict JSON schema, `store: false` so customer images are not kept, and no SDK retries. */
export function createOpenAIProductLocator(config: OpenAIProductLocatorConfig): LocateProduct {
  return async (input, signal) => {
    let image: string;
    try { image = toDataUrl(await resizeForModel(input.image)); }
    catch { return err({ code: "INVALID_LOCATOR_RESPONSE", call: null, message: "Unable to prepare the image" }); }
    const started = performance.now();
    const durationMs = () => Math.round(performance.now() - started);
    const fields = () => ({ companyId: config.companyId(), model: config.model, durationMs: durationMs() });
    let usage: ModelCallSummary["usage"] = null;
    for (let attempt = 1; ; attempt++) {
      const call = () => summarizeCall("locate", config.model, usage, durationMs(), attempt);
      let response: OpenAI.Responses.Response;
      try {
        response = await config.client.responses.create({
          model: config.model, instructions: locatorInstructions, store: false, max_output_tokens: MAX_OUTPUT_TOKENS, reasoning: { effort: REASONING_EFFORT },
          input: [{ role: "user", content: [{ type: "input_text", text: locatorText(input) }, { type: "input_image", image_url: image, detail: "auto" }] }],
          text: { format: { type: "json_schema", name: locatorSchemaName, strict: true, schema: { ...locatorJsonSchema } } },
        } as ResponseCreateParamsNonStreaming, { timeout: config.timeoutMs, maxRetries: 0, ...(signal && { signal }) });
      } catch (cause) {
        const code = failureCode(cause);
        log.warn({ event: "product_locator_request_failed", ...fields(), errorCode: code, httpStatus: cause instanceof OpenAI.APIError ? cause.status : undefined, err: cause }, "product_locator_request_failed");
        return err({ code, call: call(), message: "Product locator request failed" });
      }
      usage = addUsage(usage, response.usage ? { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens } : null);
      const answer = readResponsesAnswer(response);
      const location: Result<ProductLocation, Readonly<{ reason: AnswerRejection; message: string }>> = answer.kind === "json"
        ? parseLocatorAnswer(answer.value, input) : err({ reason: answer.reason, message: "The locator gave no usable answer" });
      if (location.success) {
        log.info({ event: "product_located", ...fields(), location: location.data.kind, attempts: attempt, inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens }, "product_located");
        return ok({ location: location.data, call: call() });
      }
      const { reason } = location.error;
      if (attempt >= MAX_ATTEMPTS || !retryableRejection(reason)) {
        log.error({ event: "product_locator_invalid_response", ...fields(), errorCode: "INVALID_LOCATOR_RESPONSE", attempts: attempt, reason,
          incompleteReason: answer.kind === "rejected" ? answer.incompleteReason ?? undefined : undefined, ...outputTokensOf(response) }, "product_locator_invalid_response");
        return err({ code: "INVALID_LOCATOR_RESPONSE", call: call(), message: `The locator answer was rejected: ${reason}` });
      }
    }
  };
}
