import OpenAI from "openai";
import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { LocateProduct } from "@core/src/features/products/application/identify-products-in-image";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import { addUsage, summarizeCall } from "@core/src/features/products/infrastructure/product-matching/call-summary";
import { locatorInstructions, locatorJsonSchema, locatorSchemaName, locatorText, parseLocatorAnswer, resizeForModel, type LocatorError } from "@core/src/features/products/infrastructure/product-matching/product-locator";
import { toDataUrl } from "@core/src/features/products/infrastructure/product-matching/product-chooser";

export type OpenAIProductLocatorConfig = Readonly<{ client: OpenAI; model: string; timeoutMs: number; companyId: () => string }>;

/** An answer that fails its schema is asked once more; transport failures are not retried here (the event bus owns those). */
const MAX_ATTEMPTS = 2;
const MAX_OUTPUT_TOKENS = 400;

function failureCode(cause: unknown): LocatorError["code"] {
  const status = cause instanceof OpenAI.APIError ? cause.status : undefined;
  return cause instanceof OpenAI.APIConnectionError || cause instanceof OpenAI.APIUserAbortError || status === undefined || status === 429 || status >= 500
    ? "PRODUCT_LOCATOR_UNAVAILABLE" : "INVALID_LOCATOR_RESPONSE";
}

/** The answer text of a completed response, or null for a refusal, an incomplete output or no text. */
function answerJson(response: OpenAI.Responses.Response): unknown {
  if (response.status === "incomplete") return null;
  const parts = response.output.flatMap((item) => item.type === "message" ? item.content : []);
  if (parts.some(({ type }) => type === "refusal")) return null;
  const text = parts.flatMap((part) => part.type === "output_text" ? [part.text] : []).join("");
  try { return JSON.parse(text); } catch { return null; }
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
          model: config.model, instructions: locatorInstructions, store: false, max_output_tokens: MAX_OUTPUT_TOKENS,
          input: [{ role: "user", content: [{ type: "input_text", text: locatorText(input) }, { type: "input_image", image_url: image, detail: "auto" }] }],
          text: { format: { type: "json_schema", name: locatorSchemaName, strict: true, schema: { ...locatorJsonSchema } } },
        } as ResponseCreateParamsNonStreaming, { timeout: config.timeoutMs, maxRetries: 0, ...(signal && { signal }) });
      } catch (cause) {
        const code = failureCode(cause);
        log.warn({ event: "product_locator_request_failed", ...fields(), errorCode: code, httpStatus: cause instanceof OpenAI.APIError ? cause.status : undefined, err: cause }, "product_locator_request_failed");
        return err({ code, call: call(), message: "Product locator request failed" });
      }
      usage = addUsage(usage, response.usage ? { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens } : null);
      const location = parseLocatorAnswer(answerJson(response), input);
      if (location.success) {
        log.info({ event: "product_located", ...fields(), location: location.data.kind, attempts: attempt, inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens }, "product_located");
        return ok({ location: location.data, call: call() });
      }
      if (attempt >= MAX_ATTEMPTS) {
        log.error({ event: "product_locator_invalid_response", ...fields(), errorCode: "INVALID_LOCATOR_RESPONSE", attempts: attempt }, "product_locator_invalid_response");
        return err({ code: "INVALID_LOCATOR_RESPONSE", call: call(), message: location.error.message });
      }
    }
  };
}
