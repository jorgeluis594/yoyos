import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { assistantConfig } from "@core/src/features/assistants/infrastructure/assistant-config";
import { insertWriteAudit } from "@core/src/features/assistants/infrastructure/write-audit-repository";
import { productNameKey } from "@core/src/features/products/domain/product-name-key";
import type { LockCreate, WriteLogContext, RecordWrite, WriteFailure, WriteTransaction } from "@core/src/features/assistants/application/product-write-ports";

const unavailable: WriteFailure = { code: "PERSISTENCE_UNAVAILABLE", message: "The change could not be saved" };

const errorCodeOf = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string") return cause.code;
  return cause instanceof Error ? cause.name : "UNKNOWN";
};

/**
 * The transaction of one assistant write: tenant isolation plus `withinTransaction` with the assistant write options (timeout, connection wait,
 * lock wait and statement limit). The only place that catches a failure that ends the transaction: it logs `assistant_product_write_failed`
 * once and answers `PERSISTENCE_UNAVAILABLE`. A business refusal returned by `work` rolls the transaction back and comes out unchanged.
 */
export const assistantWriteTransaction: WriteTransaction = async <T, E extends { code: string; message: string }>(
  companyId: CompanyId, work: () => Promise<Result<T, E>>, context: WriteLogContext,
): Promise<Result<T, E | WriteFailure>> => {
  const startedAt = Date.now();
  try {
    return await withTenantIsolation(companyId, () => withinTransaction(work, {
      timeout: assistantConfig.writeTransactionTimeoutMs, maxWait: assistantConfig.writeTransactionMaxWaitMs,
      lockTimeoutMs: assistantConfig.writeLockTimeoutMs, statementTimeoutMs: assistantConfig.writeStatementTimeoutMs,
    }));
  } catch (cause) {
    log.error({ event: "assistant_product_write_failed", companyId, connectionId: context.connectionId, tool: context.tool, stage: "transaction", errorCode: errorCodeOf(cause), durationMs: Date.now() - startedAt, err: cause }, "assistant_product_write_failed");
    return err(unavailable);
  }
};

/** Inserts the audit row in the active transaction. An entry that breaks the stored shape is a failure of the write, never skipped. */
export const recordWrite: RecordWrite = async (entry) => {
  const inserted = await insertWriteAudit(entry);
  if (inserted.success) return ok(null);
  log.error({ event: "assistant_product_write_failed", companyId: getCompanyId(), connectionId: entry.connection.id, stage: "audit", errorCode: inserted.error.code }, "assistant_product_write_failed");
  return err(unavailable);
};

/**
 * Serializes the creates that would be the same product of one connection: first on (connection, key) when a key was sent, then always on
 * (connection, name key), in that order so two creates never wait on each other crosswise. Released at commit or rollback.
 */
export const lockCreate: LockCreate = async (connectionId, request) => {
  requireActiveTransaction(getCompanyId());
  if (request.key !== null) await prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assistant_create_key:${connectionId}:${request.key}`}, 0))`;
  await prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assistant_create_name:${connectionId}:${productNameKey(request.name)}`}, 0))`;
  return ok(null);
};
