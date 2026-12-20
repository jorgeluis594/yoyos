import { priceOf } from "@core/src/shared/infrastructure/model-prices";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";

type Usage = Readonly<{ inputTokens: number; outputTokens: number }>;

/** The cost and time of one model step; the cost is null when the provider reported no usage or the model has no price. */
export function summarizeCall(step: ModelCallSummary["step"], model: string, usage: Usage | null, durationMs: number, attempts: number): ModelCallSummary {
  const price = priceOf(model);
  const costUsd = usage && price ? (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000 : null;
  return { step, model, usage, costUsd, durationMs, attempts };
}

export const addUsage = (a: Usage | null, b: Usage | null): Usage | null => a && b ? { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens } : a ?? b;
