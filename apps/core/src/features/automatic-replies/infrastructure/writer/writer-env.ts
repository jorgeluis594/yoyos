import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { priceOf } from "@core/src/shared/infrastructure/model-prices";

type Env = Readonly<Record<string, string | undefined>>;

export type WriterConfig = Readonly<{
  provider: "openai" | "fake";
  /** Must have a price in `modelPrices` when the provider is openai. */
  model: string;
  timeoutMs: number;
}>;
export type WriterConfigError = Readonly<{ code: "INVALID_WRITER_ENV" | "FAKE_IN_PRODUCTION" | "UNPRICED_MODEL"; message: string }>;

const settingsSchema = z.object({
  REPLY_WRITER_PROVIDER: z.enum(["openai", "fake"]).default("openai"),
  REPLY_WRITER_MODEL: z.string().default("gpt-6-luna"),
  REPLY_WRITER_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

/** The writer's configuration from `REPLY_WRITER_PROVIDER|_MODEL|_TIMEOUT_MS`; empty values count as unset. */
export function readWriterConfig(env: Env): Result<WriterConfig, WriterConfigError> {
  const parsed = settingsSchema.safeParse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  if (!parsed.success) return err({ code: "INVALID_WRITER_ENV", message: `Invalid configuration of the reply writer: ${parsed.error.issues.map(({ path }) => path[0]).join(", ")}` });
  const { REPLY_WRITER_PROVIDER: provider, REPLY_WRITER_MODEL: model, REPLY_WRITER_TIMEOUT_MS: timeoutMs } = parsed.data;
  if (provider === "fake" && env.NODE_ENV === "production") return err({ code: "FAKE_IN_PRODUCTION", message: "The reply writer cannot use the fake provider in production" });
  if (provider === "openai" && priceOf(model) === null) return err({ code: "UNPRICED_MODEL", message: `The reply writer names the model ${model}, which has no price in model-prices.ts` });
  return ok({ provider, model, timeoutMs });
}
