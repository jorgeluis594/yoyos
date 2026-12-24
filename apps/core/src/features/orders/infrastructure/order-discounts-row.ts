import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { Currency } from "@shared/money";
import { discountValueSchema, freeDeliveryTermsSchema, promotionSchema } from "@shared/contracts/order-discounts";
import type { OrderItem } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

/** The stored JSON of an order's discounts. It is checked strictly on write and on read. */
const manual = z.strictObject({ value: discountValueSchema, reason: z.string().nullable(), givenBy: z.strictObject({ userId: z.string().min(1), name: z.string() }) });
const lineDiscounts = z.strictObject({ promotion: promotionSchema.nullable(), manual: manual.nullable() })
  .refine((value) => value.promotion !== null || value.manual !== null);

/** The `discounts`, `regularUnitPrice` and `orderDiscountShare` columns of a line. */
export function lineDiscountColumns(item: OrderItem) {
  const { discounts } = item;
  const stored = discounts && (discounts.promotion || discounts.manual) ? lineDiscounts.parse({ promotion: discounts.promotion, manual: discounts.manual }) : null;
  return { regularUnitPrice: discounts ? new Prisma.Decimal(discounts.regularUnitPrice.amount.toString()) : null, discounts: stored,
    orderDiscountShare: new Prisma.Decimal((discounts?.orderShare.amount ?? 0).toString()) };
}

/** The `discount`, `discountAmount` and `freeDelivery` columns of an order. */
export function orderDiscountColumns(order: Pick<OrderAggregate, "discounts">) {
  const discount = order.discounts?.order ?? null;
  const terms = order.discounts?.freeDelivery ?? null;
  return { discount: discount ? manual.parse({ value: discount.value, reason: discount.reason, givenBy: discount.givenBy }) : null,
    discountAmount: new Prisma.Decimal((discount?.amount.amount ?? 0).toString()),
    freeDelivery: terms ? freeDeliveryTermsSchema.parse(terms) : null };
}

/** Prisma writes a SQL null in a JSON column only through `DbNull`. */
export const jsonColumn = (value: object | null) => value === null ? Prisma.DbNull : value as Prisma.InputJsonObject;

type StoredLine = Readonly<{ unitPrice: Prisma.Decimal; regularUnitPrice: Prisma.Decimal | null; discounts: unknown; orderDiscountShare: Prisma.Decimal }>;

/** Null for stored values that do not parse; `discounts` absent for a line that never had one. */
export function lineDiscountsFromRow(row: StoredLine, currency: Currency): Readonly<{ discounts?: OrderItem["discounts"] }> | null {
  if (row.regularUnitPrice === null && row.discounts === null && row.orderDiscountShare.isZero()) return {};
  const stored = row.discounts === null ? null : lineDiscounts.safeParse(row.discounts);
  if (stored !== null && !stored.success) return null;
  return { discounts: { regularUnitPrice: { amount: (row.regularUnitPrice ?? row.unitPrice).toNumber(), currency },
    promotion: stored?.data.promotion ?? null, manual: stored?.data.manual ?? null, orderShare: { amount: row.orderDiscountShare.toNumber(), currency } } };
}

type StoredOrder = Readonly<{ discount: unknown; discountAmount: Prisma.Decimal; freeDelivery: unknown }>;

/** Null for stored values that do not parse; `discounts` absent on an order without an order discount or a given delivery. */
export function orderDiscountsFromRow(row: StoredOrder, currency: Currency): Readonly<{ discounts?: OrderAggregate["discounts"] }> | null {
  const discount = row.discount === null ? null : manual.safeParse(row.discount);
  const terms = row.freeDelivery === null ? null : freeDeliveryTermsSchema.safeParse(row.freeDelivery);
  if ((discount !== null && !discount.success) || (terms !== null && !terms.success)) return null;
  if ((discount === null) !== row.discountAmount.isZero()) return null;
  if (discount === null && terms === null) return {};
  return { discounts: { order: discount ? { ...discount.data, amount: { amount: row.discountAmount.toNumber(), currency } } : null,
    freeDelivery: terms?.data ?? null } };
}
