import type { Result } from "@shared/result";

export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high";
export type Provider = "openai" | "fake";

export type ModelUsage = Readonly<{ inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningTokens: number }>;
/** `stage` names what asked: a reader stage, or the writer of a reply. No call is recorded at this level. */
export type StructuredModelError = Readonly<{ code: "AI_PROVIDER_UNAVAILABLE" | "DEADLINE_EXCEEDED" | "INVALID_AI_RESPONSE"; stage: string; call: null; message: string }>;

/** What a caller asks of a model: the fixed instructions, the rendered input and the strict answer schema. */
export type StructuredModelRequest = Readonly<{
  stage: string; model: string; instructions: string; input: string;
  schemaName: string; jsonSchema: Readonly<Record<string, unknown>>; reasoningEffort: ReasoningEffort; maxOutputTokens: number;
}>;
/** The answer is parsed JSON, not yet validated: the caller's parser owns that. */
export type StructuredModelAnswer = Readonly<{ json: unknown; usage: ModelUsage | null }>;
/** Exists only in infrastructure; the application sees one named port per use. */
export type StructuredModel = (request: StructuredModelRequest, signal: AbortSignal) => Promise<Result<StructuredModelAnswer, StructuredModelError>>;

export const failureOf = (request: StructuredModelRequest, code: StructuredModelError["code"], message: string): Result<never, StructuredModelError> =>
  ({ success: false, error: { code, stage: request.stage, call: null, message } });
