import OpenAI from "openai";
import type { DecisionInputPart } from "openai/resources/decisions";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { ChooseProduct } from "@core/src/features/products/application/identify-products-in-image";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import { addUsage, summarizeCall } from "@core/src/features/products/infrastructure/product-matching/call-summary";
import { BETWEEN, buildChooserPrompt, couldBeName, NONE, parseChooserAnswer, toDataUrl, type ChooserError } from "@core/src/features/products/infrastructure/product-matching/product-chooser";

export type OpenAIProductChooserConfig = Readonly<{ client: OpenAI; model: string; timeoutMs: number; companyId: () => string }>;

/** An answer that fails its schema is asked once more; transport failures are not retried here (the event bus owns those). */
const MAX_ATTEMPTS = 2;

// Timeout, network, 429 and 5xx are transient; any other failure means the request or the reply is wrong.
function failureCode(cause: unknown): ChooserError["code"] {
  const status = cause instanceof OpenAI.APIError ? cause.status : undefined;
  return cause instanceof OpenAI.APIConnectionError || (status !== undefined && (status === 429 || status >= 500))
    ? "PRODUCT_MATCHER_UNAVAILABLE" : "INVALID_MATCHER_RESPONSE";
}

/** The probability of the chosen label among the answers that are not a doubt: a model torn between «this one» and «between» is still sure the product is that one. */
function confidenceOf(answer: Readonly<{ choice: string | boolean; confidence: number; probabilities: readonly Readonly<{ value: string | boolean; probability: number }>[] }>): number {
  const chosen = answer.probabilities.find(({ value }) => value === answer.choice)?.probability;
  const doubt = answer.probabilities.find(({ value }) => value === BETWEEN)?.probability ?? 0;
  if (chosen === undefined || answer.choice === BETWEEN || doubt >= 1) return answer.confidence;
  return Math.min(1, chosen / (1 - doubt));
}

const answerOf = (decision: OpenAI.Decision, labels: readonly string[]) => {
  const product = decision.answers?.find(({ name }) => name === "product");
  if (product?.type !== "choice") return null;
  const couldBe = Object.fromEntries(labels.flatMap((label) => {
    const answer = decision.answers.find(({ name }) => name === couldBeName(label));
    return answer?.type === "predicate" ? [[label, answer.probability]] : [];
  }));
  return { choice: product.choice, confidence: confidenceOf(product), couldBe };
};

/** ChooseProduct over the OpenAI Decisions API: one choice question (a label, between or none) and, for each candidate, the probability that it could be the product. */
export function createOpenAIProductChooser(config: OpenAIProductChooserConfig): ChooseProduct {
  return async (input, signal) => {
    const prompt = await buildChooserPrompt(input);
    if (!prompt.success) return prompt;
    const { labels } = prompt.data;
    const content = prompt.data.parts.map((part): DecisionInputPart => part.kind === "text"
      ? { type: "input_text", text: part.text } : { type: "input_image", image_url: toDataUrl(part.image) });
    const started = performance.now();
    const durationMs = () => Math.round(performance.now() - started);
    const fields = () => ({ companyId: config.companyId(), model: config.model, durationMs: durationMs() });
    let usage: ModelCallSummary["usage"] = null;
    for (let attempt = 1; ; attempt++) {
      const call = () => summarizeCall("choose", config.model, usage, durationMs(), attempt);
      let decision: OpenAI.Decision;
      try {
        decision = await config.client.decisions.create({ model: config.model, input: [{ role: "user", content }], questions: [{
          type: "choice", name: "product", instructions: prompt.data.instructions,
          choices: [...labels.map((value) => ({ value, description: `Candidate ${value}` })), { value: BETWEEN, description: "Two to four candidates could be the product" }, { value: NONE, description: "None of the candidates" }],
        }, ...labels.map((label) => ({ type: "predicate" as const, name: couldBeName(label), instructions: `Candidate ${label} could be the located product.` }))] },
        { timeout: config.timeoutMs, maxRetries: 0, ...(signal && { signal }) }); // the event bus owns retries
      } catch (cause) {
        const code = failureCode(cause);
        log.warn({ event: "product_matcher_request_failed", ...fields(), errorCode: code, httpStatus: cause instanceof OpenAI.APIError ? cause.status : undefined, err: cause }, "product_matcher_request_failed");
        return err({ code, call: call(), message: "Product matcher request failed" });
      }
      usage = addUsage(usage, decision.usage ? { inputTokens: decision.usage.input_tokens, outputTokens: decision.usage.output_tokens } : null);
      const choice = parseChooserAnswer(answerOf(decision, labels), input, labels);
      if (choice.success) {
        log.info({ event: "product_visual_match_completed", ...fields(), candidates: input.candidates.length, brightened: input.brightened !== null, choice: choice.data.kind,
          confidence: choice.data.kind === "product" ? choice.data.confidence : undefined, attempts: attempt,
          inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens }, "product_visual_match_completed");
        return ok({ choice: choice.data, call: call() });
      }
      if (attempt >= MAX_ATTEMPTS) {
        log.error({ event: "product_matcher_invalid_response", ...fields(), errorCode: "INVALID_MATCHER_RESPONSE", attempts: attempt }, "product_matcher_invalid_response");
        return err({ code: "INVALID_MATCHER_RESPONSE", call: call(), message: choice.error.message });
      }
    }
  };
}
