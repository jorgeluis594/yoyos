import { createHash } from "node:crypto";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure, transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { WriteFailure } from "@core/src/features/assistants/application/product-write-ports";
import type { CreateKeyRow, CreateProductInput } from "@core/src/features/assistants/application/create-product-by-assistant";

const unavailable: WriteFailure = { code: "PERSISTENCE_UNAVAILABLE", message: "The change could not be saved" };

/** A statement-level database failure is answered as unavailable; a failure that ends the transaction, or anything else, is the transaction's to report. */
function failed(cause: unknown, stage: string): Result<never, WriteFailure> {
  if (!isPersistenceFailure(cause) || transactionFailureStage(cause)) throw cause;
  log.error({ event: "assistant_create_key_failed", companyId: getCompanyId(), stage }, "assistant_create_key_failed");
  return err(unavailable);
}

const keyRowSchema = z.strictObject({ inputFingerprint: z.string().regex(/^[0-9a-f]{64}$/), productId: z.uuid() });

/** The live key of the connection (created after `since`), parsed strictly: invalid stored data is a failure, never an absent key. */
export async function findCreateKey(connectionId: AssistantConnectionId, key: string, since: Date): Promise<Result<Readonly<{ fingerprint: string; productId: string }> | null, WriteFailure>> {
  let row: unknown;
  try {
    row = await prisma.assistantCreateKey.findFirst({ where: { connectionId, key, createdAt: { gt: since } }, select: { inputFingerprint: true, productId: true } });
  } catch (cause) {
    return failed(cause, "find");
  }
  if (row === null) return ok(null);
  const parsed = keyRowSchema.safeParse(row);
  if (!parsed.success) {
    log.error({ event: "assistant_create_key_invalid", companyId: getCompanyId(), errorCode: "INVALID_STORED_DATA" }, "assistant_create_key_invalid");
    return err(unavailable);
  }
  return ok({ fingerprint: parsed.data.inputFingerprint, productId: parsed.data.productId });
}

/** The plain insert of a create: the expired key of the same value was deleted just before and a live one returned earlier, both under the create's advisory lock. Joins the transaction. */
export async function saveCreateKey(row: CreateKeyRow): Promise<Result<null, WriteFailure>> {
  requireActiveTransaction(getCompanyId());
  try {
    await prisma.assistantCreateKey.create({ data: { connectionId: row.connectionId, key: row.key, inputFingerprint: row.fingerprint, productId: row.productId, createdAt: row.createdAt } });
    return ok(null);
  } catch (cause) {
    return failed(cause, "save");
  }
}

/** Deletes the connection's keys created at or before `before`; every create does it first so the table never keeps more than the last day of a connection. Joins the transaction. */
export async function deleteExpiredCreateKeys(connectionId: AssistantConnectionId, before: Date): Promise<Result<null, WriteFailure>> {
  requireActiveTransaction(getCompanyId());
  try {
    await prisma.assistantCreateKey.deleteMany({ where: { connectionId, createdAt: { lte: before } } });
    return ok(null);
  } catch (cause) {
    return failed(cause, "delete_expired");
  }
}

const textOf = (value: string | number | null | undefined) => (value === undefined || value === null ? null : String(value).trim());

/**
 * What «the same inputs» means for a key: the SHA-256 of the input in a fixed order, without the key itself. Option, value and variant order count (they are the order of the product);
 * links are compared after trimming. The key is not part of it and the fingerprint is never logged.
 */
export function createInputFingerprint(input: CreateProductInput): string {
  const canonical = [
    input.name.trim(), input.description === null ? null : input.description.trim(), input.hidden, input.categoryNames.map((name) => name.trim()), input.photoLinks.map((link) => link.trim()),
    input.options.map((option) => [option.name.trim(), option.values.map((value) => value.trim())]),
    input.variants.map((variant) => [variant.values.map((value) => value.trim()), textOf(variant.price), variant.stock, textOf(variant.sku), textOf(variant.purchasePrice)]),
    // Only when sent, so the keys recorded without it keep their fingerprint.
    ...input.warehouse === undefined ? [] : [input.warehouse.trim()],
  ];
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
