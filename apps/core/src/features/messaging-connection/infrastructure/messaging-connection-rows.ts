import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import { parsePhoneNumber, type MessagingConnectionId, type MessagingConnectionView, type SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { ClaimedHistoryRequest } from "@core/src/features/messaging-connection/application/request-message-history";
import type { NumberHolding } from "@core/src/features/messaging-connection/domain/number-holder";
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

const claimedHistorySchema = z.strictObject({
  externalNumberId: z.string().min(1),
  access: z.instanceof(Uint8Array).transform((bytes) => new Uint8Array(bytes) as SealedAccess),
  connectedAt: z.date(), contactsRequestedAt: z.date().nullable(), historyRequestedAt: z.date().nullable(),
});

export function parseClaimedHistoryRow(row: unknown): Result<ClaimedHistoryRequest, InvalidStoredConnection> {
  const parsed = claimedHistorySchema.safeParse(row);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_STORED_DATA", message: "The stored messaging connection is invalid." });
}

const holdingRowSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("holder"), companyId: z.uuid(), connectionId: z.uuid(), status: z.enum(["connected", "disconnected"]),
    connectedAt: z.date(), disconnectedAt: z.date().nullable(), phoneNumber }),
  z.object({ source: z.literal("mark"), companyId: z.uuid(), kind: z.enum(["connecting", "ended"]), at: z.date() }),
]);

export function parseNumberHoldingRows(rows: readonly unknown[]): Result<NumberHolding, InvalidStoredConnection> {
  const parsed = z.array(holdingRowSchema).safeParse(rows);
  if (!parsed.success) return err({ code: "INVALID_STORED_DATA", message: "The stored messaging connection is invalid." });
  return ok({
    rows: parsed.data.flatMap((row) => row.source === "holder" ? [{ companyId: row.companyId as CompanyId, connectionId: row.connectionId as MessagingConnectionId,
      status: row.status, connectedAt: row.connectedAt, disconnectedAt: row.disconnectedAt, phoneNumber: row.phoneNumber }] : []),
    marks: parsed.data.flatMap((row) => row.source === "mark" ? [{ companyId: row.companyId as CompanyId, kind: row.kind, at: row.at }] : []),
  });
}
