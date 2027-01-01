import { Prisma } from "@prisma/client";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";

/** The SQL mirror of `isOpenForMessageItems` over the order alias `o`, without the chat, which each query names itself. */
export function openForMessagesSql(closing: OrderClosing): Prisma.Sql {
  const notEnded = Prisma.sql`o.cancelled = false AND o."completedAt" IS NULL AND o."deliveryStatus" = 'pending'`;
  if (closing === "dispatch") return Prisma.sql`(${notEnded} AND o."taxSubmissionLock" IS NULL)`;
  return Prisma.sql`(${notEnded} AND o."checkoutConfirmedAt" IS NULL AND o."stockDeducted" = false
    AND NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."orderId" = o.id AND p."companyId" = o."companyId" AND p.status <> 'voided'))`;
}
