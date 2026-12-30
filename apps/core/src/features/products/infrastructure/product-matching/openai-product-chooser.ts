import OpenAI from "openai";
import type { ResponseCreateParamsNonStreaming, ResponseInputContent } from "openai/resources/responses/responses";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { ChooseProduct } from "@core/src/features/products/application/identify-products-in-image";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import { addUsage, summarizeCall } from "@core/src/features/products/infrastructure/product-matching/call-summary";
import { BETWEEN, buildChooserPrompt, NONE, parseChooserAnswer, toDataUrl, type ChooserError } from "@core/src/features/products/infrastructure/product-matching/product-chooser";
import { outputTokensOf, readResponsesAnswer, retryableRejection, type AnswerRejection } from "@core/src/features/products/infrastructure/product-matching/responses-answer";

export type OpenAIProductChooserConfig = Readonly<{ client: OpenAI; model: string; timeoutMs: number; companyId: () => string }>;

/** A malformed answer is asked once more; a cut or refused one is not, and transport failures are not retried here (the event bus owns those). */
const MAX_ATTEMPTS = 2;
/** Low effort reasons enough to tell look-alikes apart: measured on live screenshots it chose right or answered none where the Decisions API picked a twin at 0.82 (docs/image-product-search.md). */
const REASONING_EFFORT = "low";
/** Measured at most about 210 output tokens at low effort, reasoning included; the margin keeps a long reasoning from cutting the answer. */
const MAX_OUTPUT_TOKENS = 1500;
const SCHEMA_NAME = "product_choice";
/** `sameModel` is asked as a question of its own: judged with the choice, a model in another option scored as low as an unrelated product. */
export const answerInstructions = "Also give your confidence from 0 to 1 in your answer and, for each candidate, the probability from 0 to 1 that it could be the located product (couldBe). "
  + "Then answer two more questions for each candidate, apart from the choice and without changing it. "
  + "sameModel: the probability from 0 to 1 that the candidate and the located product are one model sold in different options. Compare everything except the options the listed values are of: "
  + "a candidate that differs only in those options is the same model, however different they make it look and however low its couldBe is, "
  + "and what changes along with an option (the colours of the design itself, the text that states the option, the size of a container) is part of that option. "
  + "A different drawing, pattern, logo, brand, cut or shape is another model, even when the type and the asked value agree. "
  + "Something the photo cannot show, such as a size or a capacity, is no reason to lower it. "
  + "shows, for the number of each listed value: every candidate whose own photo shows that value, judged by meaning, also when the photo writes it in other words or in another unit; "
  + "never one whose photo leaves it to be guessed.";

// Timeout, network, 429 and 5xx are transient; any other failure means the request or the reply is wrong.
function failureCode(cause: unknown): ChooserError["code"] {
  const status = cause instanceof OpenAI.APIError ? cause.status : undefined;
  return cause instanceof OpenAI.APIConnectionError || (status !== undefined && (status === 429 || status >= 500))
    ? "PRODUCT_MATCHER_UNAVAILABLE" : "INVALID_MATCHER_RESPONSE";
}

const perKey = (keys: readonly string[], value: object) =>
  ({ type: "object", additionalProperties: false, required: [...keys], properties: Object.fromEntries(keys.map((key) => [key, value])) });

/** The strict schema of chooserAnswerSchema. Every label has its own probabilities and every asked value its own list of labels, so that none is left without an answer. */
export const answerJsonSchema = (labels: readonly string[], askedValues: number) => ({
  type: "object", additionalProperties: false, required: ["choice", "confidence", "couldBe", "sameModel", ...askedValues ? ["shows"] : []], properties: {
    choice: { type: "string", enum: [...labels, BETWEEN, NONE] },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    couldBe: perKey(labels, { type: "number", minimum: 0, maximum: 1 }),
    sameModel: perKey(labels, { type: "number", minimum: 0, maximum: 1 }),
    ...askedValues && { shows: perKey(Array.from({ length: askedValues }, (_, position) => String(position)), { type: "array", items: { type: "string", enum: [...labels] } }) },
  },
});

/** ChooseProduct over the OpenAI Responses API: a strict JSON schema, low reasoning, `store: false` so customer images are not kept, and no SDK retries. */
export function createOpenAIProductChooser(config: OpenAIProductChooserConfig): ChooseProduct {
  return async (input, signal) => {
    const prompt = await buildChooserPrompt(input);
    if (!prompt.success) return prompt;
    const { labels } = prompt.data;
    const content = prompt.data.parts.map((part): ResponseInputContent => part.kind === "text"
      ? { type: "input_text", text: part.text } : { type: "input_image", image_url: toDataUrl(part.image), detail: "auto" });
    const started = performance.now();
    const durationMs = () => Math.round(performance.now() - started);
    const fields = () => ({ companyId: config.companyId(), model: config.model, durationMs: durationMs() });
    let usage: ModelCallSummary["usage"] = null;
    for (let attempt = 1; ; attempt++) {
      const call = () => summarizeCall("choose", config.model, usage, durationMs(), attempt);
      let response: OpenAI.Responses.Response;
      try {
        response = await config.client.responses.create({
          model: config.model, instructions: `${prompt.data.instructions} ${answerInstructions}`, store: false, max_output_tokens: MAX_OUTPUT_TOKENS, reasoning: { effort: REASONING_EFFORT },
          input: [{ role: "user", content }],
          text: { format: { type: "json_schema", name: SCHEMA_NAME, strict: true, schema: answerJsonSchema(labels, input.askedValues.length) } },
        } as ResponseCreateParamsNonStreaming, { timeout: config.timeoutMs, maxRetries: 0, ...(signal && { signal }) }); // the event bus owns retries
      } catch (cause) {
        const code = failureCode(cause);
        log.warn({ event: "product_matcher_request_failed", ...fields(), errorCode: code, httpStatus: cause instanceof OpenAI.APIError ? cause.status : undefined, err: cause }, "product_matcher_request_failed");
        return err({ code, call: call(), message: "Product matcher request failed" });
      }
      usage = addUsage(usage, response.usage ? { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens } : null);
      const answer = readResponsesAnswer(response);
      const choice = answer.kind === "json" ? parseChooserAnswer(answer.value, input, labels) : null;
      if (choice?.success) return ok({ ...choice.data, call: call() });
      const reason: AnswerRejection = answer.kind === "rejected" ? answer.reason : "schema_mismatch";
      if (attempt >= MAX_ATTEMPTS || !retryableRejection(reason)) {
        log.error({ event: "product_matcher_invalid_response", ...fields(), errorCode: "INVALID_MATCHER_RESPONSE", attempts: attempt, reason,
          incompleteReason: answer.kind === "rejected" ? answer.incompleteReason ?? undefined : undefined, ...outputTokensOf(response) }, "product_matcher_invalid_response");
        return err({ code: "INVALID_MATCHER_RESPONSE", call: call(), message: `The matcher answer was rejected: ${reason}` });
      }
    }
  };
}
