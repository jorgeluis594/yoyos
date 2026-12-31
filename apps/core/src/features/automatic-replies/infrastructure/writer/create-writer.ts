import OpenAI from "openai";
import { err, ok } from "@shared/functional";
import type { WriteReply, WriterError } from "@core/src/features/automatic-replies/application/write-reply";
import { readWriterConfig, type WriterConfig } from "@core/src/features/automatic-replies/infrastructure/writer/writer-env";
import { renderWriterInput, writerAnswerSchema, writerInstructions, writerJsonSchema } from "@core/src/features/automatic-replies/infrastructure/writer/writer.v1";
import { priceOf } from "@core/src/shared/infrastructure/model-prices";
import { createOpenAiStructuredModel } from "@core/src/shared/infrastructure/structured-model/openai-structured-model";
import type { StructuredModel, StructuredModelError } from "@core/src/shared/infrastructure/structured-model/structured-model";

const maxOutputTokens = 800;

const writerErrorCodes: Readonly<Record<StructuredModelError["code"], WriterError["code"]>> = {
  AI_PROVIDER_UNAVAILABLE: "WRITER_UNAVAILABLE",
  INVALID_AI_RESPONSE: "INVALID_WRITER_ANSWER",
  DEADLINE_EXCEEDED: "DEADLINE_EXCEEDED",
};

/** The writer over a structured model: one attempt, under its deadline. */
export function createReplyWriter(config: WriterConfig, model: StructuredModel): WriteReply {
  return async (input, signal) => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]);
    const answer = await model({
      stage: "reply", model: config.model, instructions: writerInstructions, input: renderWriterInput(input),
      schemaName: "reply_draft", jsonSchema: writerJsonSchema, reasoningEffort: "none", maxOutputTokens,
    }, deadline);
    if (!answer.success) {
      const code = deadline.aborted ? "DEADLINE_EXCEEDED" : writerErrorCodes[answer.error.code];
      return err({ code, message: answer.error.message });
    }
    const parsed = writerAnswerSchema.safeParse(answer.data.json);
    if (!parsed.success) return err({ code: "INVALID_WRITER_ANSWER", message: "The AI answer did not have the sentences" });
    const { usage } = answer.data;
    const price = config.provider === "openai" ? priceOf(config.model) : null;
    return ok({
      sentences: parsed.data.sentences, model: config.model,
      usage: usage && { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens },
      costUsd: price && usage ? (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000 : null,
    });
  };
}

const unavailableWriter: WriteReply = async () => err({ code: "WRITER_UNAVAILABLE", message: "No AI provider is configured for the reply writer" });

/**
 * The writer from the env. An invalid configuration stops the start; without a provider key every call answers `WRITER_UNAVAILABLE`. The
 * env never builds the fake model (it has no scripted answers): tests inject theirs through `createReplyWriter`.
 */
export function replyWriterFromEnv(env: Readonly<Record<string, string | undefined>>): WriteReply {
  const config = readWriterConfig(env);
  if (!config.success) throw new Error(config.error.message);
  const { OPENAI_API_KEY } = env;
  if (config.data.provider !== "openai" || !OPENAI_API_KEY) return unavailableWriter;
  return createReplyWriter(config.data, createOpenAiStructuredModel(new OpenAI({ apiKey: OPENAI_API_KEY, timeout: config.data.timeoutMs, maxRetries: 0 })));
}
