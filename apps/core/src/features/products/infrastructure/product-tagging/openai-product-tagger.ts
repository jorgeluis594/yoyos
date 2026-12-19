import OpenAI from "openai";
import type { DecisionInputPart } from "openai/resources/decisions";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { ChooseAttributeValues, ChooseTaxonomyNode, TaggerError } from "@core/src/features/products/application/tag-product";
import { buildLevelPrompt, buildValuesPrompt, costOf, parseLevelAnswers, parseValueAnswers, toDataUrl, type TaggerPrompt } from "@core/src/features/products/infrastructure/product-tagging/product-tagger";

export type OpenAIProductTaggerConfig = Readonly<{ client: OpenAI; model: string; timeoutMs: number; companyId: () => string }>;
export type OpenAIProductTagger = Readonly<{ chooseTaxonomyNode: ChooseTaxonomyNode; chooseAttributeValues: ChooseAttributeValues }>;

/** The Decisions API rejects a choice question with more than 255 choices (a 400): confirmed live. Levels and attributes are sized to fit, «other» and «none» included. */
export const OPENAI_MAX_CHOICES = 255;
const attemptsAllowed = 2;

// An aborted signal (the job's deadline or a stopping worker), timeout, network, 429 and 5xx are transient; any other failure means the request or the reply is wrong.
function failureCode(cause: unknown, signal: AbortSignal): TaggerError["code"] {
  if (signal.aborted || cause instanceof OpenAI.APIUserAbortError) return "TAGGER_UNAVAILABLE";
  const status = cause instanceof OpenAI.APIError ? cause.status : undefined;
  return cause instanceof OpenAI.APIConnectionError || (status !== undefined && (status === 429 || status >= 500)) ? "TAGGER_UNAVAILABLE" : "INVALID_TAGGER_RESPONSE";
}

/** Asks the prompt through the Decisions API (one choice question per list) and reads the answers; an answer that does not parse is asked once more. */
async function ask<T>(config: OpenAIProductTaggerConfig, step: ModelCallSummary["step"], prompt: TaggerPrompt, signal: AbortSignal,
  parse: (answers: ReadonlyMap<string, string>) => T | null): Promise<Result<Readonly<{ value: T; call: ModelCallSummary }>, TaggerError>> {
  const content = prompt.parts.map((part): DecisionInputPart => part.kind === "text" ? { type: "input_text", text: part.text } : { type: "input_image", image_url: toDataUrl(part.image) });
  const started = performance.now();
  let usage = null as { inputTokens: number; outputTokens: number } | null; // assigned in the loop below
  const summary = (attempts: number): ModelCallSummary => ({ step, model: config.model, usage, costUsd: costOf(config.model, usage), durationMs: Math.round(performance.now() - started), attempts });
  for (let attempt = 1; attempt <= attemptsAllowed; attempt++) {
    let decision: OpenAI.Decision;
    try {
      decision = await config.client.decisions.create({ model: config.model, input: [{ role: "user", content }],
        questions: prompt.questions.map(({ name, instructions, choices }) => ({ type: "choice" as const, name, instructions, choices: [...choices] })) },
      { timeout: config.timeoutMs, maxRetries: 0, signal }); // the event bus owns retries
    } catch (cause) {
      const code = failureCode(cause, signal);
      log.warn({ event: "product_tagger_request_failed", companyId: config.companyId(), step, model: config.model, errorCode: code, httpStatus: cause instanceof OpenAI.APIError ? cause.status : undefined, err: cause }, "product_tagger_request_failed");
      return err({ code, call: summary(attempt), message: "Product tagger request failed" });
    }
    if (decision.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + decision.usage.input_tokens, outputTokens: (usage?.outputTokens ?? 0) + decision.usage.output_tokens };
    const answers = new Map(decision.answers?.flatMap((answer) => answer.type === "choice" && answer.name && typeof answer.choice === "string" ? [[answer.name, answer.choice] as const] : []));
    const value = parse(answers);
    if (value !== null) return ok({ value, call: summary(attempt) });
    log.warn({ event: "product_tagger_invalid_answer", companyId: config.companyId(), step, attempt }, "product_tagger_invalid_answer");
  }
  return err({ code: "INVALID_TAGGER_RESPONSE", call: summary(attemptsAllowed), message: "Unexpected tagger output" });
}

/** The tagger ports over the OpenAI Decisions API; the prompt, the lists and the answer rules are the provider-neutral ones of `product-tagger`. */
export function createOpenAIProductTagger(config: OpenAIProductTaggerConfig): OpenAIProductTagger {
  return {
    chooseTaxonomyNode: async (subject, options, signal) => {
      const prompt = await buildLevelPrompt(subject, options);
      if (!prompt.success) return prompt;
      const answer = await ask(config, "tag_level", prompt.data, signal, (answers) => parseLevelAnswers(answers, options));
      return answer.success ? ok({ choice: answer.data.value, call: answer.data.call }) : answer;
    },
    chooseAttributeValues: async (subject, category, attributes, signal) => {
      const prompt = await buildValuesPrompt(subject, category, attributes);
      if (!prompt.success) return prompt;
      const answer = await ask(config, "tag_values", prompt.data, signal, (answers) => parseValueAnswers(answers, attributes));
      return answer.success ? ok({ values: answer.data.value, call: answer.data.call }) : answer;
    },
  };
}
