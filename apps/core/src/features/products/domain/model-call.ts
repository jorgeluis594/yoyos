/** The cost and time of one model step of products (tagging and the screenshot cascade), without the provider's name. */
export type ModelCallSummary = Readonly<{
  step: "tag_level" | "tag_values" | "locate" | "choose";
  model: string;
  usage: Readonly<{ inputTokens: number; outputTokens: number }> | null;
  /** US dollars, or null when the provider reported no usage. */
  costUsd: number | null;
  durationMs: number;
  /** Calls made for the step, the in-call retry included. */
  attempts: number;
}>;
