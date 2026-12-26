import type { DispatchDate } from "@shared/dispatch-date";
import { expect, test, vi } from "vitest";
import type { FreeDeliveryTerms } from "@shared/discounts";
import { err, ok } from "@shared/functional";
import { buildPendingOrder, parseDeliverySnapshot, parseRatedDeliverySelection, type RatedDeliverySelection, type OrderAggregate, type Payment } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId, OrderItemId, PaymentId, UserId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { DeliverySettingsVersion } from "@core/src/features/delivery-settings";
import type { VariantId } from "@core/src/features/products/domain/product";
import { replacementOf, setOrderDelivery, type SetDeliveryDependencies } from "@core/src/features/orders/application/set-delivery";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const context = { companyId: id(1) as CompanyId, userId: "seller" as UserId };
const delivery = { method: "store" as const, recipient: { name: "Recipient", phone: "999", identity: { kind: "absent" as const } } };
const point = { name: "Tienda", address: "Av. Lima 123", instructions: null };
const parsedHome = parseRatedDeliverySelection({ method: "home", rateId: id(6), recipient: delivery.recipient,
  destination: { districtCode: "150122", address: "Street", instructions: null } });
if (!parsedHome.success) throw new Error("Invalid rated fixture");
const home = parsedHome.data;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
function order(): OrderAggregate {
  const result = buildPendingOrder({ branchId: testBranchId, number: 1001 as OrderNumber, id: id(2) as OrderId, companyId: context.companyId, sellerId: "creator" as UserId,
    customer: { kind: "general_public" }, createdAt: new Date("2026-10-01"), items: [{ id: id(3) as OrderItemId,
      variantId: id(4) as VariantId, productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: money(10) }] });
  if (!result.success) throw new Error("Invalid fixture");
  return result.data;
}
const payment = (amount: number): Payment => ({ id: id(5) as PaymentId, orderId: id(2) as OrderId,
  amount: money(amount), status: "confirmed", method: "digital_wallet", deductStockIfPartial: false, data: { confirmedAt: new Date("2026-10-02"), confirmedBy: { kind: "seller", userId: context.userId }, evidence: { kind: "manual" } } });
const stockTime = new Date("2026-10-03T09:00:00Z");
function dependencies(current: OrderAggregate | null, amount = 3) {
  const saveDelivery = vi.fn<SetDeliveryDependencies["saveDelivery"]>(async () => ok(null));
  const publishStockEvent = vi.fn<SetDeliveryDependencies["publishStockEvent"]>(async () => ok({ kind: "not_due" }));
  const findVariantStock = vi.fn<SetDeliveryDependencies["findVariantStock"]>(async (due) => ok(new Map(due.map((order) => [order.id, new Map([[id(4) as VariantId, 5n]])]))));
  const resolveRatedDelivery = vi.fn<SetDeliveryDependencies["resolveRatedDelivery"]>(async (selection, access) => {
    if (selection.method !== "home") throw new Error("Expected home selection");
    const { rateId, ...details } = selection;
    const snapshot = parseDeliverySnapshot({ ...details,
      destination: { ...selection.destination, country: "PE", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA" },
      pricing: { rateId, quotationId: id(7), optionId: id(8), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
      recordedBy: { kind: "seller", userId: access.userId } });
    if (!snapshot.success) throw new Error(snapshot.error.message);
    return ok({ delivery: snapshot.data, cost: money(amount), dispatch: null });
  });
  const rememberOrderDetails = vi.fn<SetDeliveryDependencies["rememberOrderDetails"]>(async () => ok(null));
  const saveDispatchSchedule = vi.fn<SetDeliveryDependencies["saveDispatchSchedule"]>(async () => ok(null));
  const readOptionDispatch = vi.fn<SetDeliveryDependencies["readOptionDispatch"]>(async () => ok(null));
  const deps: SetDeliveryDependencies = { resolveRatedDelivery, transaction: async (_companyId, work) => work(),
    findOrderForUpdate: async () => ok(current), saveDelivery, saveDispatchSchedule, readOptionDispatch, publishStockEvent, findVariantStock, rememberOrderDetails,
    activeFreeDeliveries: async () => ok([]), reportFreeDeliveryLossRefused: () => {} };
  return { deps, saveDelivery, saveDispatchSchedule, readOptionDispatch, publishStockEvent, findVariantStock, resolveRatedDelivery, rememberOrderDetails };
}
import type { CustomerId } from "@core/src/features/customers/domain/customer";
import { testBranchId } from "@core/tests/support/test-branch";
const input = { orderId: id(2) as OrderId, delivery: home, expectedPrice: money(3) };

test("assigns and replaces the current snapshot with seller authorship and a complete aggregate", async () => {
  const initial = order();
  const first = await setOrderDelivery(replacementOf(input), context, dependencies(initial).deps);
  expect(first).toMatchObject({ success: true, data: { order: { delivery: { method: "home", pricing: { rateId: id(6) },
    recordedBy: { kind: "seller", userId: context.userId } }, deliveryCost: money(3), deliveryCharge: money(3), extraFeeCharge: money(0), total: money(13),
    payments: [], stockDeducted: false } } });
  if (!first.success) throw new Error("Expected assigned delivery");
  const replacement = parseRatedDeliverySelection({ ...home, rateId: id(9) });
  if (!replacement.success) throw new Error("Invalid replacement fixture");
  const second = await setOrderDelivery(replacementOf({ ...input, delivery: replacement.data, expectedPrice: money(2) }), { ...context, userId: "second-seller" as UserId }, dependencies(first.data.order, 2).deps);
  expect(second).toMatchObject({ success: true, data: { order: { delivery: { pricing: { rateId: id(9) }, recordedBy: { kind: "seller", userId: "second-seller" } },
    deliveryCost: money(2), deliveryCharge: money(2), extraFeeCharge: money(0), total: money(12) } } });
  expect(initial.delivery).toBeNull();
  expect(first.data.order.delivery?.recordedBy).toEqual({ kind: "seller", userId: "seller" });
});

test("rejects missing, cancelled and fulfilled orders before resolving delivery", async () => {
  for (const [current, code] of [
    [null, "ORDER_NOT_FOUND"], [{ ...order(), cancelled: true, cancelledAt: stockTime }, "ORDER_CANCELLED"],
    [{ ...order(), payments: [payment(10)], stockDeducted: true, stockDeductedAt: stockTime, deliveryStatus: "shipped" as const }, "DELIVERY_LOCKED"],
    [{ ...order(), payments: [payment(10)], stockDeducted: true, stockDeductedAt: stockTime, deliveredAt: new Date("2026-10-02"), deliveryStatus: "delivered" as const, completedAt: new Date("2026-10-03") }, "DELIVERY_LOCKED"],
  ] as const) {
    const f = dependencies(current);
    expect(await setOrderDelivery(replacementOf(input), context, f.deps)).toMatchObject({ success: false, error: { code } });
    expect(f.resolveRatedDelivery).not.toHaveBeenCalled();
    expect(f.saveDelivery).not.toHaveBeenCalled();
    expect(f.publishStockEvent).not.toHaveBeenCalled();
  }
});

test.each([12, 13, 15])("publishes the delivery change and answers the outcome with existing payment of %s", async (paid) => {
  const current = { ...order(), payments: [payment(paid)] };
  const f = dependencies(current);
  f.publishStockEvent.mockResolvedValue(ok(paid >= 13 ? { kind: "deducted", stock: new Map(), deductedAt: new Date("2026-09-30T12:00:00Z"), warehouseId: "w" as never } : { kind: "not_due" }));
  const result = await setOrderDelivery(replacementOf(input), context, f.deps);
  expect(result).toMatchObject({ success: true, data: { order: { stockDeducted: paid >= 13, payments: current.payments }, stockDue: null } });
  expect(f.publishStockEvent).toHaveBeenCalledWith({ companyId: context.companyId, orderId: id(2) });
});

test("saves a delivery that makes payments cover the total even with short stock", async () => {
  const f = dependencies({ ...order(), payments: [payment(13)] });
  f.publishStockEvent.mockResolvedValue(ok({ kind: "short", shortItems: [{ variantId: id(4) as VariantId, available: 0 as never }] }));
  expect(await setOrderDelivery(replacementOf(input), context, f.deps)).toMatchObject({ success: true,
    data: { order: { stockDeducted: false, total: money(13) }, stockDue: { kind: "waiting", shortItems: [{ available: 0 }] } } });
  expect(f.saveDelivery).toHaveBeenCalledTimes(1);
});

test("an unchanged delivery publishes no event", async () => {
  const first = await setOrderDelivery(replacementOf(input), context, dependencies({ ...order(), payments: [payment(2)] }).deps);
  if (!first.success) throw new Error("setup");
  const f = dependencies(first.data.order);
  const { persistDeliveryChange } = await import("@core/src/features/orders/application/set-delivery");
  expect(await persistDeliveryChange(first.data.order, first.data.order, f.deps)).toMatchObject({ success: true, data: { stockDue: null } });
  expect(f.publishStockEvent).not.toHaveBeenCalled();
  expect(f.saveDelivery).not.toHaveBeenCalled();
});

test("failed resolution and forged authority leave all writes untouched", async () => {
  const f = dependencies(order());
  const failure = err({ code: "DELIVERY_UNAVAILABLE" as const, message: "No resolver integrated" });
  f.resolveRatedDelivery.mockResolvedValue(failure);
  expect(await setOrderDelivery(replacementOf(input), context, f.deps)).toEqual(failure);
  const forged = { ...home, recordedBy: { kind: "buyer" } };
  expect(await setOrderDelivery(replacementOf({ ...input, delivery: forged as RatedDeliverySelection }), context, f.deps))
    .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  expect(f.saveDelivery).not.toHaveBeenCalled();
  expect(f.publishStockEvent).not.toHaveBeenCalled();
});

test("rated assignments charge the validated price and publish the delivery change without a client charge flag", async () => {
  const f = dependencies({ ...order(), payments: [payment(10)] });
  const resolveRatedDelivery = vi.fn<SetDeliveryDependencies['resolveRatedDelivery']>(async () => ok({
    delivery: { ...delivery, pickupPoint: point, settingsVersion: 2 as DeliverySettingsVersion,
      recordedBy: { kind: 'seller', userId: context.userId } }, cost: money(0), dispatch: null,
  }));
  const rated = { orderId: input.orderId, delivery, expectedPrice: money(0) };
  f.publishStockEvent.mockResolvedValue(ok({ kind: "deducted", stock: new Map(), deductedAt: new Date("2026-09-30T12:00:00Z"), warehouseId: "w" as never }));
  expect(await setOrderDelivery(replacementOf(rated), context, { ...f.deps, resolveRatedDelivery })).toMatchObject({ success: true, data: { order: {
    stockDeducted: true, deliveryCost: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), total: money(10),
  } } });
  expect(resolveRatedDelivery).toHaveBeenCalledWith(delivery, context, 'PEN', money(0));
  expect(f.publishStockEvent).toHaveBeenCalledTimes(1);
});

test("rated price conflicts never save delivery, stock or totals", async () => {
  const f = dependencies({ ...order(), payments: [payment(10)] });
  const failure = err({ code: 'TOTAL_CHANGED' as const, currentPrice: money(8), message: 'Review price' });
  expect(await setOrderDelivery(replacementOf({ orderId: input.orderId, delivery, expectedPrice: money(0) }), context,
    { ...f.deps, resolveRatedDelivery: async () => failure })).toEqual(failure);
  expect(f.saveDelivery).not.toHaveBeenCalled();
  expect(f.publishStockEvent).not.toHaveBeenCalled();
});

test("rejects a missing reviewed price before resolving or writing", async () => {
  const f = dependencies(order());
  expect(await setOrderDelivery(replacementOf({ orderId: input.orderId, delivery } as unknown as typeof input), context, f.deps))
    .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  expect(f.resolveRatedDelivery).not.toHaveBeenCalled();
  expect(f.saveDelivery).not.toHaveBeenCalled();
  expect(f.publishStockEvent).not.toHaveBeenCalled();
});

async function frozenHome(): Promise<OrderAggregate> {
  const assigned = await setOrderDelivery(replacementOf(input), context, dependencies(order()).deps);
  if (!assigned.success) throw new Error("Expected assigned delivery");
  return { ...assigned.data.order, payments: [payment(13)], taxSubmissionLock: { saleDocumentId: id(40), status: "issued" } };
}
const recipientChange = (name: string) => parseRatedDeliverySelection({ ...home, recipient: { ...delivery.recipient, name } });

test("an order with a live sale document replaces its delivery with a new quote and keeps its tax submission lock", async () => {
  const withReceipt = await frozenHome();
  const moved = parseRatedDeliverySelection({ ...home, destination: { districtCode: "150101", address: "Street", instructions: null } });
  if (!moved.success) throw new Error("Invalid fixture");
  const f = dependencies(withReceipt, 5);
  const result = await setOrderDelivery(replacementOf({ ...input, delivery: moved.data, expectedPrice: money(5) }), context, f.deps);
  expect(result).toMatchObject({ success: true, data: { order: { taxSubmissionLock: { status: "issued" } } } });
  expect(f.resolveRatedDelivery).toHaveBeenCalledTimes(1);
  expect(f.saveDelivery).toHaveBeenCalledTimes(1);
});

test("an order issued without a delivery can get one: the sale document does not freeze it", async () => {
  const issuedWithoutDelivery = { ...order(), payments: [payment(10)], taxSubmissionLock: { saleDocumentId: id(40), status: "issued" as const } };
  const f = dependencies(issuedWithoutDelivery);
  const result = await setOrderDelivery(replacementOf(input), context, f.deps);
  expect(result).toMatchObject({ success: true, data: { order: { taxSubmissionLock: { status: "issued" } } } });
  if (!result.success) throw new Error("Expected the delivery");
  expect(result.data.order.delivery).not.toBeNull();
  expect(f.saveDelivery).toHaveBeenCalledTimes(1);
});

test("a recipient change on an order with a sale document is quoted again like any other save", async () => {
  const current = await frozenHome();
  const selection = recipientChange("Rosa");
  if (!selection.success) throw new Error("Invalid fixture");
  const f = dependencies(current, 3);
  expect(await setOrderDelivery(replacementOf({ ...input, delivery: selection.data }), context, f.deps)).toMatchObject({ success: true });
  expect(f.resolveRatedDelivery).toHaveBeenCalledTimes(1);
});

test("a cancelled order with a sale document answers ORDER_CANCELLED", async () => {
  const frozen = await frozenHome();
  const f = dependencies({ ...frozen, cancelled: true, cancelledAt: stockTime });
  const moved = parseRatedDeliverySelection({ ...home, destination: { districtCode: "150101", address: "Street", instructions: null } });
  if (!moved.success) throw new Error("Invalid fixture");
  expect(await setOrderDelivery(replacementOf({ ...input, delivery: moved.data }), context, f.deps)).toMatchObject({ success: false, error: { code: "ORDER_CANCELLED" } });
});

test("a home delivery records the customer's last delivery and agency does not", async () => {
  const customerId = id(30) as CustomerId;
  const tied = { ...order(), customerId };
  const withHome = dependencies(tied);
  expect(await setOrderDelivery(replacementOf(input), context, withHome.deps)).toMatchObject({ success: true });
  expect(withHome.rememberOrderDetails).toHaveBeenCalledWith({ customerId, homeDelivery: { districtCode: "150122", address: "Street" } });

  const store = dependencies(tied);
  const resolveStore = vi.fn<SetDeliveryDependencies["resolveRatedDelivery"]>(async () => ok({
    delivery: { ...delivery, pickupPoint: point, settingsVersion: 2 as DeliverySettingsVersion, recordedBy: { kind: "seller", userId: context.userId } }, cost: money(0), dispatch: null }));
  expect(await setOrderDelivery(replacementOf({ orderId: input.orderId, delivery, expectedPrice: money(0) }), context, { ...store.deps, resolveRatedDelivery: resolveStore })).toMatchObject({ success: true });
  expect(store.rememberOrderDetails).not.toHaveBeenCalled();

  const untied = dependencies(order());
  expect(await setOrderDelivery(replacementOf(input), context, untied.deps)).toMatchObject({ success: true });
  expect(untied.rememberOrderDetails).not.toHaveBeenCalled();
});

const offer = (minimum: number, zones: FreeDeliveryTerms["zones"] = { kind: "all" }): FreeDeliveryTerms => ({ id: id(20), name: "Free", minimum: money(minimum), zones });
/** One unit at `price` with an order discount of `off`. */
function discountedOrder(price: number, off = 0): OrderAggregate {
  const base = order();
  const [item] = base.items;
  return { ...base, itemsTotal: money(price), total: money(price - off),
    items: [{ ...item, unitPrice: money(price), subtotal: money(price), ...off ? { discounts: { regularUnitPrice: money(price), promotion: null, manual: null, orderShare: money(off) } } : {} }],
    ...off ? { branchId: testBranchId, discounts: { order: { value: { kind: "amount" as const, amount: money(off) }, reason: null, givenBy: { userId: "seller", name: "Ana" }, amount: money(off) }, freeDelivery: null } } : {} };
}
/** An order whose home delivery, of S/ 3.00, was given under `terms`. */
async function withFreeDelivery(terms: FreeDeliveryTerms): Promise<OrderAggregate> {
  const given = await setOrderDelivery(replacementOf({ ...input, freeDeliveries: [{ ...terms, minimum: money(1), zones: { kind: "all" } }] }), context, dependencies(order()).deps);
  if (!given.success) throw new Error("Invalid free delivery fixture");
  return { ...given.data.order, discounts: { order: null, freeDelivery: terms } };
}

test("S/ 120.00 with free delivery from S/ 100.00 totals S/ 108.00 with 10 % off and with 20 % off", async () => {
  const free = await setOrderDelivery(replacementOf({ ...input, expectedPrice: money(12), freeDeliveries: [offer(100)] }), context, dependencies(discountedOrder(120, 12), 12).deps);
  expect(free).toMatchObject({ success: true, data: { order: { deliveryCost: money(12), deliveryCharge: money(0), total: money(108), discounts: { freeDelivery: offer(100) } } } });
  const charged = await setOrderDelivery(replacementOf({ ...input, expectedPrice: money(12), freeDeliveries: [offer(100)] }), context, dependencies(discountedOrder(120, 24), 12).deps);
  expect(charged).toMatchObject({ success: true, data: { order: { deliveryCharge: money(12), total: money(108) } } });
});

test("the free deliveries are read only when the caller brings none", async () => {
  const activeFreeDeliveries = vi.fn<SetDeliveryDependencies["activeFreeDeliveries"]>(async () => ok([offer(10)]));
  expect(await setOrderDelivery(replacementOf({ ...input, freeDeliveries: [] }), context, { ...dependencies(order()).deps, activeFreeDeliveries }))
    .toMatchObject({ data: { order: { deliveryCharge: money(3), total: money(13) } } });
  expect(activeFreeDeliveries).not.toHaveBeenCalled();
  expect(await setOrderDelivery(replacementOf(input), context, { ...dependencies(order()).deps, activeFreeDeliveries }))
    .toMatchObject({ data: { order: { deliveryCharge: money(0), total: money(10) } } });
  expect(activeFreeDeliveries).toHaveBeenCalledOnce();
});

test("an order keeps the free delivery it has once that is no longer offered", async () => {
  const result = await setOrderDelivery(replacementOf(input), context, dependencies(await withFreeDelivery(offer(10))).deps);
  expect(result).toMatchObject({ data: { order: { deliveryCharge: money(0), total: money(10), discounts: { freeDelivery: offer(10) } } } });
});

test("losing the free delivery is refused with its reason and the amounts, or charged", async () => {
  for (const [terms, reason] of [[offer(100), "minimum"], [offer(10, { kind: "some", zoneIds: [id(30)] }), "option"]] as const) {
    const kept = await withFreeDelivery(terms);
    const f = dependencies(kept);
    const report = vi.fn();
    expect(await setOrderDelivery(replacementOf({ ...input, freeDeliveryLoss: "refuse" }), context, { ...f.deps, reportFreeDeliveryLossRefused: report }))
      .toMatchObject({ success: false, error: { code: "FREE_DELIVERY_LOST", reason, minimum: terms.minimum, products: money(10), deliveryCharge: money(3), total: money(13) } });
    expect(f.saveDelivery).not.toHaveBeenCalled();
    expect(f.rememberOrderDetails).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith({ companyId: context.companyId, orderId: input.orderId, reason });
    for (const freeDeliveryLoss of ["accept", undefined] as const)
      expect(await setOrderDelivery(replacementOf({ ...input, freeDeliveryLoss }), context, dependencies(kept).deps))
        .toMatchObject({ success: true, data: { order: { deliveryCharge: money(3), total: money(13) } } });
  }
});

const day = (value: string) => value as DispatchDate;
const stated = (value: string | null) => ({ kind: "stated" as const, day: value === null ? null : day(value) });
const amendment = { method: "home" as const, recipient: { ...delivery.recipient, name: "Ana Pérez" }, address: "Jr. Cusco 5", instructions: null };

test("changing only the day keeps the author, the price and the agency", async () => {
  const current = { ...await frozenHome(), scheduledDispatchDate: day("2026-12-31"), deliveryTransitDays: 2 as const };
  const f = dependencies(current);
  const result = await setOrderDelivery({ orderId: input.orderId, change: { kind: "day" }, dispatch: stated("2027-01-05") }, { ...context, userId: "other" as UserId }, f.deps);
  expect(result).toMatchObject({ success: true, data: { order: { scheduledDispatchDate: "2027-01-05", deliveryTransitDays: 2, delivery: current.delivery, total: current.total } } });
  expect(f.saveDispatchSchedule).toHaveBeenCalledWith(current.id, current.companyId, { scheduledDispatchDate: "2027-01-05", deliveryTransitDays: 2 });
  expect(f.saveDelivery).not.toHaveBeenCalled();
  expect(f.publishStockEvent).not.toHaveBeenCalled();
});

test("the app route sets the day of an order without delivery and leaves the delivery undefined", async () => {
  const f = dependencies(order());
  expect(await setOrderDelivery({ orderId: input.orderId, change: { kind: "day" }, dispatch: stated("2026-12-29") }, context, f.deps))
    .toMatchObject({ success: true, data: { order: { delivery: null, scheduledDispatchDate: "2026-12-29", deliveryTransitDays: null } } });
  expect(f.readOptionDispatch).not.toHaveBeenCalled();
});

test("a day change without a stated day and a shipped or cancelled order are refused", async () => {
  const unstated = dependencies(order());
  expect(await setOrderDelivery({ orderId: input.orderId, change: { kind: "day" }, dispatch: { kind: "unstated" } }, context, unstated.deps))
    .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  for (const [current, code] of [[{ ...order(), cancelled: true, cancelledAt: stockTime }, "ORDER_CANCELLED"],
    [{ ...order(), payments: [payment(10)], stockDeducted: true, stockDeductedAt: stockTime, deliveryStatus: "shipped" as const }, "DELIVERY_LOCKED"]] as const) {
    const f = dependencies(current);
    expect(await setOrderDelivery({ orderId: input.orderId, change: { kind: "day" }, dispatch: stated("2026-12-29") }, context, f.deps))
      .toMatchObject({ success: false, error: { code } });
    expect(f.saveDispatchSchedule).not.toHaveBeenCalled();
  }
});

test("an amendment of an order without delivery is refused", async () => {
  const f = dependencies(order());
  expect(await setOrderDelivery({ orderId: input.orderId, change: { kind: "amend", amendment }, dispatch: { kind: "unstated" } }, context, f.deps))
    .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  expect(f.saveDelivery).not.toHaveBeenCalled();
});

test("an amendment quotes nothing, keeps the price and remembers the corrected home address", async () => {
  const current = { ...await frozenHome(), customerId: id(50) as CustomerId };
  const f = dependencies(current);
  const result = await setOrderDelivery({ orderId: input.orderId, change: { kind: "amend", amendment }, dispatch: { kind: "unstated" } }, context, f.deps);
  expect(result).toMatchObject({ success: true, data: { order: { total: current.total, delivery: { destination: { address: "Jr. Cusco 5" }, pricing: { rateId: id(6) } } } } });
  expect(f.resolveRatedDelivery).not.toHaveBeenCalled();
  expect(f.rememberOrderDetails).toHaveBeenCalledWith({ customerId: id(50), homeDelivery: { districtCode: "150122", address: "Jr. Cusco 5" } });
});

test("a replacement that states no day keeps the saved day with the transit time of the rate", async () => {
  const f = dependencies({ ...order(), scheduledDispatchDate: day("2026-12-31") });
  const resolve = f.resolveRatedDelivery.getMockImplementation()!;
  f.resolveRatedDelivery.mockImplementation(async (...args) => {
    const resolved = await resolve(...args);
    return resolved.success ? ok({ ...resolved.data, dispatch: { days: [day("2026-12-29")], transitDays: 3 as const } }) : resolved;
  });
  expect(await setOrderDelivery(replacementOf(input), context, f.deps)).toMatchObject({ success: true, data: { order: { scheduledDispatchDate: "2026-12-31", deliveryTransitDays: 3 } } });
  expect(f.saveDelivery).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ scheduledDispatchDate: "2026-12-31", deliveryTransitDays: 3 }));
});
