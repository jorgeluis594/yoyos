import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { orderClosings, type OrderClosing } from "@core/src/features/orders/domain/order-closing";
import type { OrderId } from "@core/src/features/orders/domain/order";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

const storedClosing = z.enum(orderClosings);

function unavailable(event: string, cause: unknown, message: string) {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId: getCompanyId(), errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message });
}

/** The company's order closing rule, read uncached. A failed read is never answered with a default. */
export async function findOrderClosing(): Promise<Result<OrderClosing, PersistenceError | InvalidStoredData>> {
  try {
    const company = await prisma.company.findUnique({ where: { id: getCompanyId() }, select: { orderClosing: true } });
    const parsed = storedClosing.safeParse(company?.orderClosing);
    if (parsed.success) return ok(parsed.data);
    log.error({ event: "unable_to_read_order_closing", companyId: getCompanyId(), errorCode: "INVALID_STORED_DATA" }, "unable_to_read_order_closing");
    return err({ code: "INVALID_STORED_DATA", message: "Invalid stored order closing rule" });
  } catch (cause) {
    return unavailable("unable_to_read_order_closing", cause, "Unable to read the order closing rule");
  }
}

/** Writes only when the value differs, and says whether it did. */
export async function saveOrderClosing(closing: OrderClosing): Promise<Result<Readonly<{ changed: boolean }>, PersistenceError>> {
  try {
    const { count } = await prisma.company.updateMany({ where: { id: getCompanyId(), orderClosing: { not: closing } }, data: { orderClosing: closing } });
    return ok({ changed: count > 0 });
  } catch (cause) {
    return unavailable("unable_to_save_order_closing", cause, "Unable to save the order closing rule");
  }
}

/** Of these orders, the ones not cancelled, not completed, pending of delivery and with a document lock. */
export async function findDocumentClosedOrderIds(orderIds: readonly OrderId[]): Promise<Result<ReadonlySet<OrderId>, PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT o.id FROM "Order" o WHERE o."companyId" = ${getCompanyId()}::uuid AND o.id = ANY(${[...orderIds]}::uuid[])
      AND o.cancelled = false AND o."completedAt" IS NULL AND o."deliveryStatus" = 'pending' AND o."taxSubmissionLock" IS NOT NULL`;
    return ok(new Set(rows.map((row) => row.id as OrderId)));
  } catch (cause) {
    return unavailable("unable_to_find_document_closed_orders", cause, "Unable to read the orders closed by their document");
  }
}
