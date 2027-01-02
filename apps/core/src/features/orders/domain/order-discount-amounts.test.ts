import { describe, expect, test } from "vitest";
import type { FreeDeliveryTerms, Promotion } from "@shared/discounts";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, ManualDiscount, OrderId, OrderItem, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import { orderRevisions } from "@core/src/features/orders/domain/order-revisions";
import { buildPendingOrder, orderStateMachine, previewOrderTotal, settleFreeDelivery, type DeliverySnapshot, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { VariantId } from "@core/src/features/products/domain/product";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const itemId = (n: number) => id(n) as OrderItemId;
const promotion: Promotion = { id: id(70), name: "Polos 20", value: { kind: "percent", percent: 20 } };
const given = (percent: number): ManualDiscount => ({ value: { kind: "percent", percent }, reason: null, givenBy: { userId: "ana", name: "Ana" } });
const promoted = (regular: number) => ({ regularUnitPrice: pen(regular), promotion, manual: null, orderShare: pen(0) });
const free: FreeDeliveryTerms = { id: id(80), name: "Desde 60", minimum: pen(60), zones: { kind: "some", zoneIds: [id(90)] } };

type Line = Readonly<{ n: number; quantity: number; unitPrice: number; discounts?: OrderItem["discounts"] }>;
const build = (lines: readonly Line[]): OrderAggregate => {
  const built = buildPendingOrder({ branchId: testBranchId, number: 1001 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId, sellerId: "seller" as UserId, customer: { kind: "general_public" },
    createdAt: new Date("2026-12-23T12:00:00Z"), items: lines.map((line) => ({ id: itemId(line.n), variantId: id(100 + line.n) as VariantId, productName: "Polo", variantAttributes: {}, sku: null,
      quantity: line.quantity as PositiveInteger, unitPrice: pen(line.unitPrice), ...line.discounts ? { discounts: line.discounts } : {} })) });
  if (!built.success) throw new Error(built.error.message);
  return built.data;
};
const unwrap = <T>(result: Readonly<{ success: true; data: T }> | Readonly<{ success: false; error: unknown }>) => {
  if (!result.success) throw new Error(JSON.stringify(result.error));
  return result.data;
};
/** The order discount enters through the same recalculation every item change runs. */
const withOrderDiscount = (order: OrderAggregate, discount: ManualDiscount) =>
  unwrap(orderStateMachine.appendItems({ ...order, discounts: { order: { ...discount, amount: pen(0) }, freeDelivery: null } }, [], () => itemId(99)));
const home = { method: "home", recipient: { name: "Carla", phone: "+51977909427", identity: { kind: "absent" } },
  destination: { country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", address: "Jr. 1", instructions: null },
  pricing: { quotationId: id(91), rateId: id(92), optionId: id(93), settingsVersion: 1, deliveryPayment: "prepaid", extraFee: null }, recordedBy: { kind: "buyer" } } as unknown as DeliverySnapshot;
const delivered = (order: OrderAggregate, cost: number) => unwrap(orderStateMachine.setDelivery(order, { resolved: { delivery: home, cost: pen(cost), zoneId: id(90), dispatch: null } }));
const reference = () => delivered(withOrderDiscount(build([{ n: 3, quantity: 2, unitPrice: 40, discounts: promoted(50) }]), given(10)), 10);

describe("an order that holds discounts", () => {
  test("2 polos at 50 with 20 %, 10 % on the order and 10 of delivery total 82", () => {
    const order = reference();
    expect(order).toMatchObject({ itemsTotal: pen(80), total: pen(82), deliveryCharge: pen(10), deliveryZoneId: id(90) });
    expect(order.discounts?.order?.amount).toEqual(pen(8));
    expect(order.items[0].discounts?.orderShare).toEqual(pen(8));
    expect(orderStateMachine.getPaymentSummary(order)).toMatchObject({ success: true, data: { balanceDue: pen(82) } });
  });

  test("the order discount is spread again over the lines when they change", () => {
    const order = withOrderDiscount(build([{ n: 3, quantity: 1, unitPrice: 40, discounts: promoted(50) }, { n: 4, quantity: 1, unitPrice: 20 }]), given(10));
    expect(order.items.map((item) => item.discounts?.orderShare)).toEqual([pen(4), pen(2)]);
    const more = unwrap(orderStateMachine.setItemQuantity(order, itemId(4), 3));
    expect(more).toMatchObject({ itemsTotal: pen(100), total: pen(90) });
    expect(more.items.map((item) => item.discounts?.orderShare)).toEqual([pen(4), pen(6)]);
  });

  test("fewer units spread the order discount again, also when the old share is larger than the new subtotal", () => {
    for (const [before, percent, share, total] of [[10, 50, 5, 5], [11, 10, 1, 9]] as const) {
      const order = withOrderDiscount(build([{ n: 3, quantity: before, unitPrice: 10 }]), given(percent));
      const lowered = unwrap(orderStateMachine.setItemQuantity(order, itemId(3), 1));
      expect(lowered).toMatchObject({ itemsTotal: pen(10), total: pen(total), discounts: { order: { amount: pen(share) } } });
      expect(lowered.items[0].discounts?.orderShare).toEqual(pen(share));
    }
  });

  test("an order discount that rounds to nothing after a change is not stored", () => {
    const order = withOrderDiscount(build([{ n: 3, quantity: 2, unitPrice: 0.4 }, { n: 4, quantity: 1, unitPrice: 0.4 }]), given(1));
    expect(order.discounts?.order?.amount).toEqual(pen(0.01));
    const lowered = unwrap(orderStateMachine.removeItem(order, itemId(3)));
    expect(lowered).toMatchObject({ itemsTotal: pen(0.4), total: pen(0.4) });
    expect(lowered).not.toHaveProperty("discounts");
    expect(lowered.items[0]).not.toHaveProperty("discounts");
    expect(orderStateMachine.getPaymentSummary(lowered)).toMatchObject({ success: true });
  });

  test("an aggregate whose shares or total do not match its discounts is refused", () => {
    const order = reference();
    for (const broken of [{ total: pen(90) }, { items: [{ ...order.items[0], discounts: { ...order.items[0].discounts!, orderShare: pen(7) } }] as const },
      { discounts: { order: null, freeDelivery: free } }])
      expect(orderStateMachine.getPaymentSummary({ ...order, ...broken })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  });

  test("a line costs zero only by a discount, and an order always charges something", () => {
    const line = { n: 3, quantity: 1, unitPrice: 0 };
    const zero = { regularUnitPrice: pen(50), promotion: null, manual: given(100), orderShare: pen(0) };
    expect(build([{ ...line, discounts: zero }, { n: 4, quantity: 1, unitPrice: 20 }]).total).toEqual(pen(20));
    expect(() => build([line, { n: 4, quantity: 1, unitPrice: 20 }])).toThrow();
    expect(() => build([{ ...line, discounts: zero }])).toThrow("The products must charge something");
  });

  test("a free delivery is given while its minimum and zone are met, kept by a new delivery and taken when they are not", () => {
    const order = reference();
    const freed = unwrap(settleFreeDelivery(order, [free]));
    expect(freed).toMatchObject({ deliveryCharge: pen(0), total: pen(72), discounts: { freeDelivery: free } });
    expect(delivered(freed, 15)).toMatchObject({ deliveryCost: pen(15), deliveryCharge: pen(0), total: pen(72) });
    const elsewhere = unwrap(orderStateMachine.setDelivery(freed, { resolved: { delivery: home, cost: pen(15), zoneId: id(94), dispatch: null } }));
    expect(elsewhere).toMatchObject({ deliveryCharge: pen(15), total: pen(87), discounts: { freeDelivery: null } });
    expect(unwrap(settleFreeDelivery(order, []))).toBe(order);
  });

  test("the preview of a rate charges the products after discounts and applies the free delivery", () => {
    const rate = { price: pen(10), deliveryPayment: "prepaid" as const, extraFee: null, zoneId: id(90) };
    expect(previewOrderTotal({ products: pen(72), savings: pen(0) }, rate)).toEqual({ success: true, data: { deliveryCharge: pen(10), total: pen(82), freeDelivery: null, savings: pen(0) } });
    expect(previewOrderTotal({ products: pen(72), savings: pen(0), offers: [free] }, rate)).toMatchObject({ data: { deliveryCharge: pen(0), total: pen(72), freeDelivery: free } });
  });

  test("previewing a rate adds its price only when it gives the delivery, and keeps the total it gave before", () => {
    const rate = { price: pen(10), deliveryPayment: "prepaid" as const, extraFee: null, zoneId: id(90) };
    const order = { products: pen(72), savings: pen(28.1), offers: [free] };
    expect(previewOrderTotal(order, rate)).toEqual({ success: true, data: { deliveryCharge: pen(0), total: pen(72), freeDelivery: free, savings: pen(38.1) } });
    expect(previewOrderTotal(order, { ...rate, zoneId: id(94) })).toEqual({ success: true, data: { deliveryCharge: pen(10), total: pen(82), freeDelivery: null, savings: pen(28.1) } });
    expect(previewOrderTotal(order, { ...rate, deliveryPayment: "at_destination" })).toEqual({ success: true, data: { deliveryCharge: pen(0), total: pen(72), freeDelivery: null, savings: pen(28.1) } });
  });

  test("a rate that gives the delivery saves its price on an order without other savings", () => {
    const rate = { price: pen(10), deliveryPayment: "prepaid" as const, extraFee: null, zoneId: id(90) };
    expect(previewOrderTotal({ products: pen(72), savings: pen(0), offers: [free] }, rate)).toMatchObject({ data: { savings: pen(10) } });
  });

  test("another variant keeps the line's promotion and manual discount", () => {
    const order = build([{ n: 3, quantity: 1, unitPrice: 35, discounts: { ...promoted(50), manual: given(30) } }]);
    const replaced = unwrap(orderStateMachine.replaceItemVariant(order, itemId(3), { variantId: id(200) as VariantId, productName: "Polo", variantAttributes: {}, sku: null, unitPrice: pen(60) }, null, () => itemId(5)));
    expect(replaced.items[0]).toMatchObject({ id: itemId(5), unitPrice: pen(42), discounts: { regularUnitPrice: pen(60), promotion, manual: given(30) } });
  });

  test("a manual discount that no longer beats the promotion is not stored", () => {
    for (const manual of [{ kind: "amount", amount: pen(12) }, { kind: "amount", amount: pen(14) }] as const) {
      const order = build([{ n: 3, quantity: 1, unitPrice: 35, discounts: { ...promoted(50), manual: { ...given(30), value: manual } } }]);
      const replaced = unwrap(orderStateMachine.replaceItemVariant(order, itemId(3), { variantId: id(200) as VariantId, productName: "Polo", variantAttributes: {}, sku: null, unitPrice: pen(70) }, null, () => itemId(5)));
      expect(replaced.items[0]).toMatchObject({ unitPrice: pen(56), discounts: { regularUnitPrice: pen(70), promotion, manual: null } });
    }
  });

  test("two lines that become one keep the largest manual discount for all the units, also when only one had it", () => {
    const order = build([{ n: 3, quantity: 1, unitPrice: 35, discounts: { ...promoted(50), manual: given(30) } }, { n: 4, quantity: 10, unitPrice: 40, discounts: promoted(50) }]);
    const merged = unwrap(orderStateMachine.replaceItemVariant(order, itemId(3), { variantId: id(104) as VariantId, productName: "Polo", variantAttributes: {}, sku: null, unitPrice: pen(50) }, null, () => itemId(5)));
    expect(merged.items).toHaveLength(1);
    expect(merged.items[0]).toMatchObject({ id: itemId(4), quantity: 11, unitPrice: pen(35), subtotal: pen(385), discounts: { manual: given(30), promotion } });
  });

  test.each([
    { name: "keeps the promotion of the replaced line", replaced: { price: 40, discounts: promoted(50) }, remaining: { price: 50 }, variant: 50, offered: undefined, unitPrice: 40, regular: 50, promotionId: promotion.id },
    { name: "takes the best of the promotions it is given", replaced: { price: 40, discounts: promoted(50) }, remaining: { price: 50 }, variant: 50,
      offered: [promotion, { id: id(71), name: "Polos 30", value: { kind: "percent" as const, percent: 30 } }], unitPrice: 35, regular: 50, promotionId: id(71) },
    { name: "takes the current regular price", replaced: { price: 40, discounts: promoted(50) }, remaining: { price: 40, discounts: promoted(50) }, variant: 45, offered: undefined, unitPrice: 36, regular: 45, promotionId: promotion.id },
  ])("two lines that become one: it $name", ({ replaced, remaining, variant, offered, unitPrice, regular, promotionId }) => {
    const order = build([{ n: 3, quantity: 1, unitPrice: replaced.price, discounts: replaced.discounts }, { n: 4, quantity: 1, unitPrice: remaining.price, discounts: remaining.discounts }]);
    const merged = unwrap(orderStateMachine.replaceItemVariant(order, itemId(3), { variantId: id(104) as VariantId, productName: "Polo", variantAttributes: {}, sku: null, unitPrice: pen(variant),
      ...offered ? { promotions: offered } : {} }, null, () => itemId(5)));
    expect(merged.items[0]).toMatchObject({ id: itemId(4), quantity: 2, unitPrice: pen(unitPrice), subtotal: pen(unitPrice * 2), discounts: { regularUnitPrice: pen(regular), promotion: { id: promotionId } } });
  });

  test("two lines that become one keep stored a promotion that does not apply to the current price, and keep the existing price without any discount", () => {
    const amountOff: Promotion = { id: id(72), name: "Menos 20", value: { kind: "amount", amount: pen(20) } };
    const replacement = (price: number) => ({ variantId: id(104) as VariantId, productName: "Polo", variantAttributes: {}, sku: null, unitPrice: pen(price) });
    const promotedOrder = build([{ n: 3, quantity: 1, unitPrice: 30, discounts: { ...promoted(50), promotion: amountOff } }, { n: 4, quantity: 1, unitPrice: 50 }]);
    const cheaper = unwrap(orderStateMachine.replaceItemVariant(promotedOrder, itemId(3), replacement(15), null, () => itemId(5)));
    expect(cheaper.items[0]).toMatchObject({ unitPrice: pen(15), subtotal: pen(30), discounts: { regularUnitPrice: pen(15), promotion: amountOff, manual: null } });
    const plain = build([{ n: 3, quantity: 1, unitPrice: 50 }, { n: 4, quantity: 1, unitPrice: 50 }]);
    const joined = unwrap(orderStateMachine.replaceItemVariant(plain, itemId(3), replacement(45), null, () => itemId(5)));
    expect(joined.items[0]).toMatchObject({ unitPrice: pen(50), subtotal: pen(100) });
    expect(joined.items[0]).not.toHaveProperty("discounts");
  });

  test("an order without discounts keeps its items revision", () => {
    const plain = build([{ n: 3, quantity: 2, unitPrice: 50 }]);
    // The digest core gave this order before discounts existed.
    expect(orderRevisions(plain).items).toBe("uLF22KpFc8zsH2tNUWEruUWgdHEPwVAD0zjMl1oeBjA");
    const discounted = build([{ n: 3, quantity: 2, unitPrice: 50, discounts: { regularUnitPrice: pen(50), promotion: null, manual: given(10), orderShare: pen(0) } }]);
    expect(orderRevisions(discounted).items).not.toBe(orderRevisions(plain).items);
    expect(orderRevisions(withOrderDiscount(plain, given(10))).items).not.toBe(orderRevisions(plain).items);
  });
});
