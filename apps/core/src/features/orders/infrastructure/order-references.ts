import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { orderSource } from "@core/src/features/orders/domain/order-state-machine";

/** What a stock movement shows of the order it came from. */
export type OrderReference = Readonly<{ number: number; source: ReturnType<typeof orderSource>; sellerId: UserId | null }>;
type ReferenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

/** The company's orders among these ids, in one query; an order that no longer exists (an expired catalog order) is absent. */
export async function findOrderReferences(orderIds: readonly OrderId[]): Promise<Result<ReadonlyMap<OrderId, OrderReference>, ReferenceError>> {
  if (orderIds.length === 0) return ok(new Map());
  try {
    const rows = await prisma.order.findMany({ where: { id: { in: [...orderIds] } }, select: { id: true, number: true, fromCatalog: true, chatId: true, registerShiftId: true, sellerId: true } });
    const references = new Map<OrderId, OrderReference>();
    for (const row of rows) {
      if (row.number > BigInt(Number.MAX_SAFE_INTEGER) || row.number < 1n) {
        return err({ code: "INVALID_STORED_DATA", message: "Unable to read orders" });
      }
      references.set(row.id as OrderId, { number: Number(row.number), source: orderSource(row), sellerId: row.sellerId as UserId | null });
    }
    return ok(references);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read orders" });
  }
}
