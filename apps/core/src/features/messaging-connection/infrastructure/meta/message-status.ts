import { z } from "zod";
import type { MessageStatus } from "@core/src/features/messaging-connection/domain/message-status";

/** One of the `statuses` of Meta's `messages` notice. */

const statusSchema = z.object({
  id: z.string().min(1).max(512),
  status: z.string(),
  timestamp: z.union([z.string().regex(/^\d{1,11}$/).transform(Number), z.number().int()]).pipe(z.number().int().positive().max(100_000_000_000)),
  biz_opaque_callback_data: z.string().max(512).optional(),
  errors: z.array(z.object({ code: z.number() })).optional(),
});

const failureOf = (code: number | undefined) => code === 131042 ? "payment" as const : code === 131047 ? "window_closed" as const : "other" as const;

export function messageStatusOf(externalNumberId: string, value: unknown): MessageStatus | "unsupported" | "invalid" {
  const parsed = statusSchema.safeParse(value);
  if (!parsed.success) return "invalid";
  const { id, status, timestamp, biz_opaque_callback_data: reference, errors } = parsed.data;
  const base = { externalNumberId, externalMessageId: id, reference: reference ?? null, at: new Date(timestamp * 1000) };
  if (status === "sent" || status === "delivered" || status === "read") return { ...base, kind: status };
  if (status !== "failed") return "unsupported";
  const code = errors?.[0]?.code;
  return { ...base, kind: "failed", failure: failureOf(code), providerErrorCode: code === undefined ? null : String(code) };
}
