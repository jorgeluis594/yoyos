import { describe, expect, test } from "vitest";
import type { FreeDeliveryTerms } from "@shared/discounts";
import { checkoutView, type CheckoutOrder } from "@core/src/features/orders/domain/checkout";
import { orderSavings } from "@core/src/features/orders/domain/order-savings";
import type { ManualDiscount, OrderItem } from "@core/src/features/orders/domain/order";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const author = { userId: "ana", name: "Ana Vendedora" };
const manual: ManualDiscount = { value: { kind: "percent", percent: 10 }, reason: "Cliente frecuente", givenBy: author };
const promotion = { id: "00000000-0000-4000-8000-000000000070", name: "Jeans de fiesta", value: { kind: "percent" as const, percent: 20 } };
const free: FreeDeliveryTerms = { id: "00000000-0000-4000-8000-000000000080", name: "Envío de regalo", minimum: pen(100), zones: { kind: "all" } };
const line = (quantity: number, unitPrice: number, regular?: number, given: "promotion" | "manual" = "promotion") => ({
  variantId: "v", productName: "Jean", variantAttributes: {}, sku: null, quantity, unitPrice: pen(unitPrice), subtotal: pen(unitPrice * quantity),
  ...regular === undefined ? {} : { discounts: { regularUnitPrice: pen(regular), promotion: given === "promotion" ? promotion : null, manual: given === "manual" ? manual : null, orderShare: pen(0) } },
} as unknown as OrderItem);
const order = (changes: Partial<CheckoutOrder> = {}): CheckoutOrder => ({
  id: "00000000-0000-4000-8000-000000000001", companyId: "00000000-0000-4000-8000-000000000002", companyName: "Store", number: 1001, buyer: null, billing: null,
  items: [line(2, 96, 120)], itemsTotal: pen(192), discounts: { order: { ...manual, amount: pen(12) }, freeDelivery: free }, total: pen(180), delivery: null,
  deliveryCost: pen(10), cancelled: false, checkoutEnabledAt: new Date("2026-12-01T00:00:00Z"), checkoutConfirmedAt: null, fromCatalog: false, taxSubmissionLock: null,
  ...changes,
} as unknown as CheckoutOrder);
const view = (value: CheckoutOrder) => {
  const result = checkoutView(value);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
};

describe("orderSavings", () => {
  test("two jeans at 120 with 20 % and 12 off the order save 60 before the delivery and 70 with a free one of 10", () => {
    expect(orderSavings(order())).toEqual({ beforeDelivery: pen(60), withDelivery: pen(70) });
  });

  test("a promotion and a manual discount that won both count, times the quantity", () => {
    expect(orderSavings(order({ items: [line(3, 40.1, 50.2), line(2, 45, 50, "manual")], discounts: undefined })))
      .toEqual({ beforeDelivery: pen(40.3), withDelivery: pen(40.3) });
  });

  test("the price by quantity, pickup, a delivery that costs 0 and one paid at destination save nothing", () => {
    // The price by quantity is the line's price: it carries no discounts. Pickup and at destination never hold a free delivery.
    const plain = { items: [line(10, 8)], itemsTotal: pen(80), discounts: undefined };
    for (const deliveryCost of [null, pen(0), pen(15)]) expect(orderSavings(order({ ...plain, deliveryCost }))).toEqual({ beforeDelivery: pen(0), withDelivery: pen(0) });
    expect(orderSavings(order({ discounts: { order: null, freeDelivery: free }, items: [line(1, 96)], deliveryCost: pen(0) }))).toEqual({ beforeDelivery: pen(0), withDelivery: pen(0) });
  });

  test("an additional charge changes the total and not the savings", () => {
    const delivery = { method: "home", pricing: { extraFee: { name: "Embalaje", amount: pen(5), payment: "prepaid" } } } as unknown as CheckoutOrder["delivery"];
    const charged = view(order({ delivery, total: pen(185) }));
    expect(charged.total).toEqual(pen(185));
    expect(charged.savings).toEqual(view(order()).savings);
  });

  test("a cancelled order and one without savings carry no savings", () => {
    expect(view(order()).savings).toEqual({ beforeDelivery: pen(60), withDelivery: pen(70) });
    expect(view(order({ cancelled: true }))).not.toHaveProperty("savings");
    expect(view(order({ items: [line(10, 8)], discounts: undefined }))).not.toHaveProperty("savings");
  });

  test("the public checkout carries no promotion, reason or author next to the savings", () => {
    const { freeDelivery: _terms, ...published } = view(order({ items: [line(2, 96, 120), line(1, 45, 50, "manual")] }));
    void _terms;
    expect(published.savings).toBeDefined();
    const text = JSON.stringify(published);
    for (const secret of [promotion.name, promotion.id, manual.reason!, author.name, free.name]) expect(text).not.toContain(secret);
  });
});
