import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parsePhoneNumber, type MessagingConnectionView } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { InvalidStoredConnection } from "@core/src/features/messaging-connection/application/errors";

const phoneNumber = z.string().transform((text, context) => {
  const parsed = parsePhoneNumber(text);
  if (parsed.success) return parsed.data;
  context.addIssue({ code: "custom", message: parsed.error.message });
  return z.NEVER;
});

/** The screen's columns: the sealed `access` is never one of them. */
const viewRowSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("connected"), phoneNumber, connectedAt: z.date(), disconnectedAt: z.null() }),
  z.strictObject({ status: z.literal("disconnected"), phoneNumber, connectedAt: z.date(), disconnectedAt: z.date() }),
]);

export function parseConnectionViewRow(row: unknown): Result<MessagingConnectionView, InvalidStoredConnection> {
  const parsed = viewRowSchema.safeParse(row);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_STORED_DATA", message: "The stored messaging connection is invalid." });
}
