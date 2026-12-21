import type OpenAI from "openai";

/** Why a model's structured answer was not usable; only these codes are logged, never the answer itself. */
export type AnswerRejection = "incomplete" | "refusal" | "unparsable" | "schema_mismatch" | "invalid_box";

/** The JSON a completed Responses answer carries, or why there is none. An incomplete answer (the output limit, reasoning included, ran out) and a refusal repeat when asked again. */
export type ResponsesAnswer =
  | Readonly<{ kind: "json"; value: unknown }>
  | Readonly<{ kind: "rejected"; reason: Extract<AnswerRejection, "incomplete" | "refusal" | "unparsable">; incompleteReason: string | null }>;

export function readResponsesAnswer(response: OpenAI.Responses.Response): ResponsesAnswer {
  if (response.status === "incomplete") return { kind: "rejected", reason: "incomplete", incompleteReason: response.incomplete_details?.reason ?? null };
  const parts = response.output.flatMap((item) => item.type === "message" ? item.content : []);
  if (parts.some(({ type }) => type === "refusal")) return { kind: "rejected", reason: "refusal", incompleteReason: null };
  const text = parts.flatMap((part) => part.type === "output_text" ? [part.text] : []).join("");
  try { return { kind: "json", value: JSON.parse(text) }; } catch { return { kind: "rejected", reason: "unparsable", incompleteReason: null }; }
}

/** Rejections worth one more paid call: a malformed answer can come out right the second time; a cut or refused one comes out the same. */
export const retryableRejection = (reason: AnswerRejection) => reason === "unparsable" || reason === "schema_mismatch" || reason === "invalid_box";

/** The output and reasoning tokens of a response, for the rejection log. */
export const outputTokensOf = (response: OpenAI.Responses.Response) =>
  ({ outputTokens: response.usage?.output_tokens, reasoningTokens: response.usage?.output_tokens_details?.reasoning_tokens });
