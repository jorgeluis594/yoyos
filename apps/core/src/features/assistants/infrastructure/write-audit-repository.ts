import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { agentNameLengthIsValid, type AgentName, type AssistantConnectionId, type OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import { auditFields, writeOperations, type WriteAuditEntry } from "@core/src/features/assistants/domain/write-audit";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";

export type WriteAuditError = Readonly<{ code: "INVALID_AUDIT_ENTRY" | "INVALID_STORED_DATA"; message: string }>;

const auditValue = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]);
const changeSchema = z.strictObject({ field: z.enum(auditFields), before: auditValue, after: auditValue, warehouse: z.strictObject({ id: z.uuid(), name: z.string().min(1) }).optional() })
  .refine((change) => change.warehouse === undefined || change.field === "stock")
  .transform(({ warehouse, ...change }) => (warehouse === undefined ? change : { ...change, warehouse }));
const changesSchema = z.array(changeSchema).min(1);
const photoSourcesSchema = z.array(z.strictObject({ imageId: z.uuid(), link: z.string().min(1) }));

/** The stored shape, shared by the insert (validated before the statement) and the read (validated after it). */
const auditRowSchema = z.strictObject({
  id: z.uuid(),
  companyId: z.uuid().optional(),
  connectionId: z.uuid(),
  oauthClientId: z.string().min(1),
  agentName: z.string().refine(agentNameLengthIsValid).nullable(),
  returnKind: z.enum(["web", "this_device"]),
  returnDomain: z.string().min(1).max(253).nullable(),
  authorizedByUserId: z.string().min(1),
  operation: z.enum(writeOperations),
  productId: z.uuid(),
  variantId: z.uuid().nullable(),
  variantLabel: z.string().nullable(),
  variantSku: z.string().nullable(),
  changes: changesSchema,
  photoSources: photoSourcesSchema,
  createdAt: z.date(),
}).refine((row) => (row.returnKind === "web") === (row.returnDomain !== null))
  .refine((row) => (row.operation === "edit_variant") === (row.variantId !== null && row.variantLabel !== null));

function rowOf(entry: WriteAuditEntry) {
  const { connection, variant } = entry;
  return {
    id: entry.id,
    connectionId: connection.id,
    oauthClientId: connection.oauthClientId,
    agentName: connection.agentName,
    returnKind: connection.returnTarget.kind,
    returnDomain: connection.returnTarget.kind === "web" ? connection.returnTarget.domain : null,
    authorizedByUserId: connection.authorizedByUserId,
    operation: entry.operation,
    productId: entry.productId,
    variantId: variant?.id ?? null,
    variantLabel: variant?.label ?? null,
    variantSku: variant?.sku ?? null,
    changes: entry.changes,
    photoSources: entry.photoSources,
    createdAt: entry.at,
  };
}

/**
 * Inserts the audit row of an assistant write inside the caller's transaction, so the write and its record commit or roll back together.
 * An entry that breaks the stored shape (no changes, a variant on a product operation) is refused before any statement.
 */
export async function insertWriteAudit(entry: WriteAuditEntry): Promise<Result<void, WriteAuditError>> {
  const parsed = auditRowSchema.safeParse(rowOf(entry));
  if (!parsed.success) {
    log.error({ event: "assistant_write_audit_invalid", errorCode: "INVALID_AUDIT_ENTRY" }, "assistant_write_audit_invalid");
    return err({ code: "INVALID_AUDIT_ENTRY", message: "Invalid assistant write audit entry" });
  }
  requireActiveTransaction(getCompanyId());
  const row = parsed.data;
  await prisma.$executeRaw`
    INSERT INTO "AssistantWriteAudit" ("id", "connectionId", "oauthClientId", "agentName", "returnKind", "returnDomain", "authorizedByUserId", "operation",
      "productId", "variantId", "variantLabel", "variantSku", "changes", "photoSources", "createdAt")
    VALUES (${row.id}::uuid, ${row.connectionId}::uuid, ${row.oauthClientId}, ${row.agentName}, ${row.returnKind}, ${row.returnDomain}, ${row.authorizedByUserId}, ${row.operation},
      ${row.productId}::uuid, ${row.variantId}::uuid, ${row.variantLabel}, ${row.variantSku}, ${JSON.stringify(row.changes)}::jsonb, ${JSON.stringify(row.photoSources)}::jsonb, ${row.createdAt})`;
  return ok(undefined);
}

/** Reads the audit rows of a product, oldest first. Every row is parsed strictly: invalid stored data is `INVALID_STORED_DATA`. */
export async function readWriteAudits(productId: string): Promise<Result<readonly WriteAuditEntry[], WriteAuditError>> {
  const rows = await prisma.$queryRaw<unknown[]>`
    SELECT "id", "connectionId", "oauthClientId", "agentName", "returnKind", "returnDomain", "authorizedByUserId", "operation",
      "productId", "variantId", "variantLabel", "variantSku", "changes", "photoSources", "createdAt"
    FROM "AssistantWriteAudit" WHERE "productId" = ${productId}::uuid ORDER BY "createdAt", "id"`;
  const entries: WriteAuditEntry[] = [];
  for (const raw of rows) {
    const parsed = auditRowSchema.safeParse(raw);
    if (!parsed.success) {
      log.error({ event: "assistant_write_audit_row_invalid", errorCode: "INVALID_STORED_DATA" }, "assistant_write_audit_row_invalid");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored assistant write audit" });
    }
    const row = parsed.data;
    entries.push({
      id: row.id,
      operation: row.operation,
      connection: {
        id: row.connectionId as AssistantConnectionId, oauthClientId: row.oauthClientId as OAuthClientId, agentName: row.agentName as AgentName | null,
        returnTarget: row.returnKind === "web" && row.returnDomain !== null ? { kind: "web", domain: row.returnDomain } : { kind: "this_device" },
        authorizedByUserId: row.authorizedByUserId as UserId,
      },
      productId: row.productId,
      variant: row.variantId !== null && row.variantLabel !== null ? { id: row.variantId, label: row.variantLabel, sku: row.variantSku } : null,
      changes: row.changes,
      photoSources: row.photoSources,
      at: row.createdAt,
    });
  }
  return ok(entries);
}
