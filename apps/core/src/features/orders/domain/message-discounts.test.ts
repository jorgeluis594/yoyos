import { describe, expect, test } from "vitest";
import type { DiscountValue, FreeDeliveryTerms, Promotion } from "@shared/discounts";
import { discountDoubtVariant, settleMessageDiscounts, type DiscountsBefore } from "@core/src/features/orders/domain/message-discounts";
import { discountLine } from "@core/src/features/orders/domain/order-discounts";
import { buildPendingOrder, orderStateMachine, type DeliverySnapshot, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, ManualDiscount, OrderId, OrderItem, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const off = (amount: number): DiscountValue => ({ kind: "amount", amount: pen(amount) });
const givenBy = { userId: "seller", name: "Seller" };
const manual = (value: DiscountValue): ManualDiscount => ({ value, reason: null, givenBy });
const newItemId = () => id(99) as OrderItemId;
const rebuild = (order: OrderAggregate, items: readonly OrderItem[]) => {
  const built = orderStateMachine.appendItems({ ...order, items: items as unknown as OrderAggregate["items"] }, [], newItemId);
  if (!built.success) throw new Error(built.error.message);
  return built.data;
};

type Line = Readonly<{ n: number; quantity?: number; price: number; manual?: DiscountValue; promotion?: Promotion }>;
const order = (lines: readonly Line[], orderDiscount?: DiscountValue): OrderAggregate => {
  const built = buildPendingOrder({ branchId: testBranchId, number: 1023 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId, sellerId: "seller" as UserId, customer: { kind: "general_public" },
    createdAt: new Date("2026-12-23T12:00:00Z"), items: lines.map(({ n, quantity = 1, price }) => ({ id: id(n) as OrderItemId, variantId: id(100 + n) as VariantId, productName: `P${n}`,
      variantAttributes: {}, sku: null, quantity: quantity as PositiveInteger, unitPrice: pen(price) })) });
  if (!built.success) throw new Error(built.error.message);
  const items = built.data.items.map((item, index) => {
    const { manual: value, promotion, price } = lines[index]!;
    if (!value && !promotion) return item;
    const priced = discountLine(item, { regular: pen(price), promotions: promotion ? [promotion] : [], request: value ? { value, reason: null } : undefined, author: givenBy });
    if (!priced.success) throw new Error(priced.error.message);
    return priced.data;
  });
  return rebuild(orderDiscount ? { ...built.data, discounts: { order: { ...manual(orderDiscount), amount: pen(0) }, freeDelivery: null } } : built.data, items);
};
const without = (from: OrderAggregate, ...ns: number[]) => rebuild(from, from.items.filter((item) => !ns.includes(Number(item.id.slice(-12)))));
const settle = (before: OrderAggregate, after: OrderAggregate, offers: readonly FreeDeliveryTerms[] = []) => {
  const settled = settleMessageDiscounts(before, after, offers);
  if (!settled.success) throw new Error(settled.error.message);
  return settled.data;
};

describe("settleMessageDiscounts", () => {
  test("a message that leaves the products at zero removes the order discount first", () => {
    const before = order([{ n: 3, price: 50 }, { n: 4, price: 20, manual: off(5) }], off(30));
    const settled = settle(before, without(before, 3));
    // Without the order discount the «Gorra» still charges, so its own discount stays.
    expect(settled.order).toMatchObject({ total: pen(15), items: [{ unitPrice: pen(15), discounts: { manual: { value: off(5) } } }] });
    expect(settled.order.discounts).toBeUndefined();
    expect(settled.removed).toEqual({ order: manual(off(30)), lines: [], freeDelivery: null });
  });

  test("the manual product discounts go when removing the order discount is not enough", () => {
    const before = order([{ n: 3, price: 50 }, { n: 4, price: 20, manual: { kind: "percent", percent: 100 } }], off(30));
    const settled = settle(before, without(before, 3));
    expect(settled.order).toMatchObject({ total: pen(20), items: [{ unitPrice: pen(20) }] });
    expect(settled.order.items[0]).not.toHaveProperty("discounts");
    expect(settled.removed).toMatchObject({ order: manual(off(30)), lines: [{ itemId: id(4), manual: manual({ kind: "percent", percent: 100 }) }] });
  });

  test("an amount that reaches a changed price is removed, and a gift the order already had stays", () => {
    const before = order([{ n: 3, price: 50 }, { n: 4, price: 20, manual: off(20) }, { n: 5, quantity: 2, price: 10, manual: off(8) }]);
    // The price by quantity of the last line falls to what its discount takes off.
    const cheaper = rebuild(before, before.items.map((item) => item.id === id(5) ? { ...item, unitPrice: pen(0), discounts: { ...item.discounts!, regularUnitPrice: pen(8) } } : item));
    const settled = settle(before, cheaper);
    expect(settled.order.items.map((item) => item.unitPrice.amount)).toEqual([50, 0, 8]);
    expect(settled.removed).toMatchObject({ order: null, lines: [{ itemId: id(5) }] });
  });

  test("nothing is removed from a change that leaves something to charge", () => {
    const before = order([{ n: 3, price: 50 }, { n: 4, price: 20 }], off(10));
    expect(settle(before, without(before, 4))).toMatchObject({ removed: null, order: { total: pen(40) } });
  });

  test("a free delivery the message no longer meets is charged and kept to restore", () => {
    const terms: FreeDeliveryTerms = { id: id(7), name: "Desde 60", minimum: pen(60), zones: { kind: "all" } };
    const plain = order([{ n: 3, price: 50 }, { n: 4, price: 20 }]);
    const before: OrderAggregate = { ...plain, delivery: { method: "home", pricing: { deliveryPayment: "prepaid", extraFee: null } } as unknown as DeliverySnapshot,
      deliveryCost: pen(10), deliveryCharge: pen(0), discounts: { order: null, freeDelivery: terms } };
    const settled = settle(before, without(before, 4));
    expect(settled.order).toMatchObject({ deliveryCharge: pen(10), total: pen(60) });
    expect(settled.removed).toEqual({ order: null, lines: [], freeDelivery: terms });
  });
});

describe("discountDoubtVariant", () => {
  const removed: DiscountsBefore = { order: manual(off(30)), lines: [], freeDelivery: null };
  const full = order([{ n: 3, price: 50 }, { n: 4, quantity: 3, price: 20 }]);

  test("points at the removed line, else at the lowered one", () => {
    expect(discountDoubtVariant(full.items, [full.items[1]!], removed)).toBe(id(103));
    expect(discountDoubtVariant(full.items, [full.items[0], { ...full.items[1]!, quantity: 1 as PositiveInteger }], removed)).toBe(id(104));
  });

  test("points at the line that lost its own discount", () => {
    const lost: DiscountsBefore = { order: null, lines: [{ itemId: id(4) as OrderItemId, manual: manual(off(8)) }], freeDelivery: null };
    expect(discountDoubtVariant(full.items, [{ ...full.items[1]!, quantity: 4 as PositiveInteger }], lost)).toBe(id(104));
  });

  test("points nowhere when only a free delivery was lost", () => {
    expect(discountDoubtVariant(full.items, [full.items[1]!], { order: null, lines: [], freeDelivery: null })).toBeNull();
    expect(discountDoubtVariant(full.items, [full.items[1]!], null)).toBeNull();
  });
});
