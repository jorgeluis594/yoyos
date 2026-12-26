import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId, CompanyId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { FindChatOrdersError, OrderMark } from "@core/src/features/orders/application/find-chat-orders";
import { findOrderAggregatesByIds } from "@core/src/features/orders/infrastructure/order-repository";

type Stage = "marks" | "order_in_progress";

function unavailable(stage: Stage, cause: unknown): Result<never, FindChatOrdersError> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "unable_to_read_chat_orders", stage, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_chat_orders");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat orders" });
}

type MarkRow = Readonly<{ messageId: string; orderId: string; number: bigint | number; created: boolean }>;

/**
 * Not-undone order messages with at least one item change of their own; `created` when the message wrote the order's lowest `seq` (undone and superseded
 * rows count). The changes of a seller's choice carry the buyer's message but are not the message's: an order a choice created marks no message as creating it.
 */
export async function findOrderMarks(messageIds: readonly ChatMessageId[]): Promise<Result<readonly OrderMark[], FindChatOrdersError>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<MarkRow[]>`SELECT m."messageId" AS "messageId", m."orderId" AS "orderId", o.number AS number,
        COALESCE(m."messageId" = (SELECT CASE WHEN c."resolutionId" IS NULL THEN c."messageId" END FROM "OrderItemChange" c WHERE c."companyId" = m."companyId" AND c."orderId" = m."orderId" ORDER BY c.seq LIMIT 1), false) AS created
      FROM "OrderMessage" m JOIN "Order" o ON o."companyId" = m."companyId" AND o.id = m."orderId"
      WHERE m."companyId" = ${companyId}::uuid AND m."messageId" = ANY(${[...messageIds]}::uuid[]) AND m."undoneAt" IS NULL
        AND EXISTS (SELECT 1 FROM "OrderItemChange" c WHERE c."companyId" = m."companyId" AND c."messageId" = m."messageId" AND c."orderId" = m."orderId" AND c."resolutionId" IS NULL)`;
    return ok(rows.map((row) => ({ messageId: row.messageId as ChatMessageId, kind: row.created ? "created" : "changed", orderId: row.orderId as OrderId, number: Number(row.number) as OrderNumber })));
  } catch (cause) {
    return unavailable("marks", cause);
  }
}

/** The chat's most recently created order that is neither cancelled nor completed: one id by the `(companyId, chatId, createdAt DESC)` index, then one aggregate. */
export async function findOrderInProgress(chatId: ChatId): Promise<Result<OrderAggregate | null, FindChatOrdersError>> {
  const companyId = getCompanyId();
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Order"
      WHERE "companyId" = ${companyId}::uuid AND "chatId" = ${chatId}::uuid AND NOT cancelled AND "completedAt" IS NULL
      ORDER BY "createdAt" DESC, number DESC LIMIT 1`;
    if (rows.length === 0) return ok(null);
    const found = await findOrderAggregatesByIds([rows[0].id as OrderId], companyId as CompanyId);
    if (!found.success) return found.error.code === "INVALID_ORDER" ? err({ code: "INVALID_STORED_DATA", message: "Invalid stored order" }) : err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat orders" });
    return ok(found.data[0] ?? null);
  } catch (cause) {
    return unavailable("order_in_progress", cause);
  }
}
