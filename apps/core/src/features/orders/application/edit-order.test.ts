import type { DispatchDate } from "@shared/dispatch-date";
import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { SellableVariant } from "@core/src/features/orders/domain/catalog-order";
import type { CompanyId, ContactId, OrderId, OrderItem, OrderItemId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { DeliveryEdit, OrderLineQuantity, OrderLineRequest, OrderPart } from "@core/src/features/orders/domain/order-edit";
import { orderRevisions } from "@core/src/features/orders/domain/order-revisions";
import { parseDeliverySnapshot, type DeliveryPricing, type DeliverySnapshot, type OrderAggregate, type Payment, type RatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import type { VariantId } from "@core/src/features/products/domain/product";
import { editOrder, type EditOrderDependencies, type EditOrderInput } from "@core/src/features/orders/application/edit-order";
import { settleTypedCustomer as settleTypedWith, type SettleDeps } from "@core/src/features/customers/application/settle-customer";
import { correctCustomer as correctWith } from "@core/src/features/customers/application/correct-customer";
import type { Customer, CustomerDocument, CustomerId, CustomerName, FavoritePaymentMethodId, PhoneNumber as CustomerPhone } from "@core/src/features/customers/domain/customer";
import { testBranchId } from "@core/tests/support/test-branch";
import type { DeliveryDistrict } from "@shared/locations";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const at = new Date("2026-09-29T12:00:00Z");
const access = { companyId: id(2) as CompanyId, userId: "seller" as UserId, userName: "Ana", discountAuthority: "unlimited" as const };
const district = { country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima" } as unknown as DeliveryDistrict;
const pricing = { quotationId: id(20), rateId: id(21), optionId: id(22), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null } as DeliveryPricing;
const ana = { name: "Ana", phone: "999", identity: { kind: "absent" } } as const;
const home: DeliverySnapshot = { method: "home", recipient: ana, destination: { ...district, address: "Av. Lima 123", instructions: "Timbre roto" }, pricing, recordedBy: { kind: "buyer" } };

const variantOf = (n: number) => id(n + 100) as VariantId;
const item = (n: number, name: string, attributes: Record<string, string>, quantity: number, unit: number): OrderItem => ({ id: id(n) as OrderItemId, variantId: variantOf(n),
  productName: name, variantAttributes: attributes, sku: `SKU-${n}`, quantity: quantity as PositiveInteger, unitPrice: money(unit), subtotal: money(unit * quantity), mentionedPrice: null, stockDeductedQuantity: 0 });
// Order 1042: two «Traje» lines at S/ 89.00 and «Deadpool · M» at S/ 120.00, paid S/ 150.00 with Yape.
const payment: Payment = { id: id(60) as PaymentId, orderId: id(1) as OrderId, amount: money(150), status: "confirmed", method: "digital_wallet", deductStockIfPartial: false,
  data: { confirmedAt: at, confirmedBy: { kind: "seller", userId: access.userId }, evidence: { kind: "manual" } } };
const order = (overrides: Partial<OrderAggregate> = {}): OrderAggregate => ({
  branchId: testBranchId, number: 1042 as OrderNumber, id: id(1) as OrderId, companyId: access.companyId, sellerId: "seller" as UserId, fromCatalog: false,
  buyerContact: null, buyer: { contactId: id(50) as ContactId, name: "Luis", phone: "+51999111222" }, checkoutEnabledAt: null, checkoutConfirmedAt: null,
  createdAt: at, scheduledDispatchDate: null, deliveryTransitDays: null, shippedAt: null, deliveredAt: null, completedAt: null, cancelled: false, cancelledAt: null,
  items: [item(3, "Traje", { Talla: "S" }, 1, 89), item(4, "Traje", { Talla: "M" }, 1, 89), item(5, "Deadpool", { Talla: "M" }, 1, 120)] as never,
  payments: [payment], delivery: null, deliveryStatus: "pending", stockDeducted: false, stockDeductedAt: null, stockWarehouseId: null,
  itemsTotal: money(298), deliveryCost: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), total: money(298), taxSubmissionLock: null, billing: null, ...overrides,
});
const withHome = (overrides: Partial<OrderAggregate> = {}) => order({ delivery: home, deliveryCost: money(10), deliveryCharge: money(10), extraFeeCharge: money(0), total: money(308), ...overrides });
const line = (n: number, quantity: number): OrderLineRequest => ({ variantId: variantOf(n), quantity: quantity as OrderLineQuantity });
const lines = (...entries: OrderLineRequest[]) => entries as unknown as EditOrderInput["items"] extends infer I ? (I extends { lines: infer L } ? L : never) : never;
const sellable = (n: number, unit: number): SellableVariant => ({ variantId: variantOf(n), productName: "Nuevo", variantAttributes: { Talla: "L" }, sku: null, unitPrice: money(unit), available: 5, volumePrices: [] });
const ratedHome = { method: "home", rateId: id(21), recipient: ana, destination: { districtCode: "150101", address: "Av. Lima 123", instructions: "Timbre roto" } } as unknown as RatedDeliverySelection;

type Stored = { current: OrderAggregate | null };

const customerOf = (n: number, name: string | null, phone: string | null, document: CustomerDocument | null = null): Customer =>
  ({ id: id(n) as CustomerId, name: name as CustomerName | null, phone: phone as CustomerPhone | null, document, lastDelivery: null, lastBilling: null, favoritePaymentMethodId: null });
const carla = customerOf(70, "Carla Ríos", "+51977909427");
const rosa = customerOf(71, "Rosa Díaz", "+51988111222");
const yape = id(300) as FavoritePaymentMethodId;
const bcp = id(301) as FavoritePaymentMethodId;
/** The empty customer of the order's WhatsApp contact. */
const emptyContactCustomer = customerOf(80, null, null);

/** The customers of a company in memory, with the real identity rules of the customers feature on top. */
function customerStore(initial: readonly Customer[]) {
  const rows = new Map<string, Customer>(initial.map((customer) => [customer.id, customer]));
  const identityLocks: string[] = [];
  let sequence = 900;
  const repository: SettleDeps = {
    lockIdentity: async (operation) => { identityLocks.push(operation); return ok(null); },
    loadCandidates: async ({ current, phone, document }) => ok({
      current: (current && rows.get(current)) || null,
      byPhone: phone ? [...rows.values()].find((customer) => customer.phone === phone) ?? null : null,
      byDocument: document ? [...rows.values()].find((customer) => customer.document?.type === document.type && customer.document.number === document.number) ?? null : null,
    }),
    insert: async (created) => { const customer = { ...customerOf(sequence++, created.name, created.phone, created.document) }; rows.set(customer.id, customer); return ok(customer); },
    updateIdentity: async (customerId, change) => { const customer = { ...rows.get(customerId)!, ...change }; rows.set(customerId, customer); return ok(customer); },
  };
  /** The company's current payment methods are `yape` and `bcp`; any other id is refused like a deleted or foreign one. */
  const setFavoritePaymentMethod: EditOrderDependencies["setFavoritePaymentMethod"] = async ({ customerId, paymentMethodId }) => {
    if (paymentMethodId !== null && paymentMethodId !== yape && paymentMethodId !== bcp) return err({ code: "PAYMENT_METHOD_NOT_FOUND", message: "Payment method not found" });
    const customer = rows.get(customerId)!;
    rows.set(customerId, { ...customer, favoritePaymentMethodId: paymentMethodId });
    return ok({ changed: customer.favoritePaymentMethodId !== paymentMethodId });
  };
  return { rows, identityLocks, repository, setFavoritePaymentMethod };
}

function dependencies(stored: Stored, overrides: Partial<EditOrderDependencies> = {}, customers: readonly Customer[] = [carla, rosa, emptyContactCustomer]) {
  const writes: string[] = [];
  const calls: string[] = [];
  const store = customerStore(customers);
  const setOrderCustomer = vi.fn<EditOrderDependencies["setOrderCustomer"]>(async () => ok(null));
  const moveContactToCustomer = vi.fn<EditOrderDependencies["moveContactToCustomer"]>(async () => ok({ moved: true }));
  const rememberOrderDetails = vi.fn<EditOrderDependencies["rememberOrderDetails"]>(async () => ok(null));
  const ensureCustomerForContact = vi.fn<EditOrderDependencies["ensureCustomerForContact"]>(async () => ok({ customerId: emptyContactCustomer.id }));
  const lockContact = vi.fn<EditOrderDependencies["lockContact"]>(async () => { calls.push("lockContact"); return ok(null); });
  const findOrderContact = vi.fn<EditOrderDependencies["findOrderContact"]>(async () => ok(stored.current?.buyer?.contactId ?? null));
  const saveItemChanges = vi.fn<EditOrderDependencies["saveItemChanges"]>(async () => { writes.push("items"); return ok(null); });
  const saveOrderCustomer = vi.fn<EditOrderDependencies["saveOrderCustomer"]>(async () => { writes.push("customer"); return ok(null); });
  const saveDelivery = vi.fn<EditOrderDependencies["saveDelivery"]>(async () => { writes.push("delivery"); return ok(null); });
  const saveDispatchSchedule = vi.fn<EditOrderDependencies["saveDispatchSchedule"]>(async () => { writes.push("day"); return ok(null); });
  const readOptionDispatch = vi.fn<EditOrderDependencies["readOptionDispatch"]>(async () => ok(null));
  const saveOrderBilling = vi.fn<EditOrderDependencies["saveOrderBilling"]>(async () => { writes.push("billing"); return ok(null); });
  const publishStockEvent = vi.fn<EditOrderDependencies["publishStockEvent"]>(async () => ok({ kind: "not_due" }));
  const publishStockIncreased = vi.fn<EditOrderDependencies["publishStockIncreased"]>(async () => ok(null));
  const findSellableVariants = vi.fn<EditOrderDependencies["findSellableVariants"]>(async () => ok([sellable(3, 89), sellable(4, 89), sellable(5, 120), sellable(9, 50)]));
  const resolveRatedDelivery = vi.fn<EditOrderDependencies["resolveRatedDelivery"]>(async (_selection, _access, _currency, expectedPrice) => {
    const snapshot = parseDeliverySnapshot({ ...home, recordedBy: { kind: "seller", userId: access.userId } });
    if (!snapshot.success) throw new Error(snapshot.error.message);
    return ok({ delivery: snapshot.data, cost: expectedPrice, dispatch: null });
  });
  const customerDependencies: Pick<EditOrderDependencies, "findOrderContact" | "lockContact" | "ensureCustomerForContact" | "setOrderCustomer" | "moveContactToCustomer" | "rememberOrderDetails" | "findCustomerForOrder" | "settleTypedCustomer" | "correctCustomer" | "setFavoritePaymentMethod"> = { findOrderContact, lockContact, ensureCustomerForContact, setOrderCustomer, moveContactToCustomer, rememberOrderDetails,
    findCustomerForOrder: async ({ customerId }) => ok(store.rows.get(customerId) ?? null),
    settleTypedCustomer: (input) => settleTypedWith(input, store.repository),
    correctCustomer: (input) => correctWith(input, store.repository), setFavoritePaymentMethod: store.setFavoritePaymentMethod };
  const deps: EditOrderDependencies = { transaction: async (_companyId, work) => work(), findOfferedVariants: findSellableVariants, findAddition: async () => ok(false), saveAddition: async () => ok(null),
    findOrderForUpdate: async () => { calls.push("findOrderForUpdate"); return ok(stored.current); },
    ...customerDependencies,
    findSellableVariants, findVariantPricing: async () => ok(new Map()), resolveRatedDelivery,
    findProductIdsOfVariants: async () => ok(new Map()), activePromotions: async () => ok(new Map()), activeFreeDeliveries: async () => ok([]), sellerDiscountCap: async () => ok(null),
    reportDiscountRefused: () => {}, reportFreeDeliveryLossRefused: () => {}, saveItemChanges, saveOrderCustomer, saveOrderBilling, saveDelivery, saveDispatchSchedule, readOptionDispatch, publishStockEvent, publishStockIncreased,
    findVariantStock: async (due) => ok(new Map(due.map((order) => [order.id, new Map([[variantOf(3), 5n], [variantOf(4), 5n], [variantOf(5), 5n]])]))), newItemId: () => id(900) as OrderItemId, ...overrides };
  return { deps, writes, calls, store, setOrderCustomer, moveContactToCustomer, rememberOrderDetails, ensureCustomerForContact, findOrderContact, saveItemChanges, saveOrderCustomer, saveOrderBilling, saveDelivery, saveDispatchSchedule, readOptionDispatch, publishStockEvent, publishStockIncreased, findSellableVariants, resolveRatedDelivery };
}
const revisionsOf = (stored: OrderAggregate) => orderRevisions(stored);
const request = (stored: OrderAggregate, parts: Partial<Record<OrderPart, unknown>>): EditOrderInput => {
  const revisions = revisionsOf(stored);
  const input: Record<string, unknown> = { orderId: stored.id };
  for (const [part, value] of Object.entries(parts)) input[part] = { base: revisions[part as OrderPart], ...(value as object) };
  return input as EditOrderInput;
};
const replaceEdit = (price = 10): DeliveryEdit => ({ kind: "replace", selection: ratedHome, expectedPrice: money(price) });
const amendEdit: DeliveryEdit = { kind: "amend", amendment: { method: "home", recipient: { ...ana, name: "Ana Pérez" }, address: "Jr. Cusco 5", instructions: null } };
const deadpoolTwo = lines(line(3, 1), line(4, 1), line(5, 2));

test("saves items, customer and delivery together and returns the recalculated order", async () => {
  const stored = order();
  const { deps, writes } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { items: { lines: deadpoolTwo }, customer: { value: { name: "Marta", phone: "+51999000111" } }, delivery: { change: replaceEdit() } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["items", "customer", "delivery"], order: { itemsTotal: money(418), deliveryCharge: money(10), extraFeeCharge: money(0), total: money(428),
    buyer: { name: "Marta", phone: "+51999000111" }, delivery: { recordedBy: { kind: "seller", userId: "seller" } } } } });
  expect(writes).toEqual(["items", "customer", "delivery"]);
});

test("raises Deadpool to 2 keeping the payment and the delivery unchanged", async () => {
  const stored = withHome();
  const { deps } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { items: { lines: deadpoolTwo } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { order: { itemsTotal: money(418), total: money(428), payments: [payment], delivery: home } } });
});

test("answers ORDER_CHANGED naming the items when a chat message changed them since the view loaded", async () => {
  const stored = order();
  const input = request(stored, { items: { lines: deadpoolTwo } });
  const changed = order({ items: [item(3, "Traje", { Talla: "S" }, 2, 89), item(4, "Traje", { Talla: "M" }, 1, 89), item(5, "Deadpool", { Talla: "M" }, 1, 120)] as never });
  const { deps, writes } = dependencies({ current: changed });
  expect(await editOrder(input, access, deps)).toEqual(err({ code: "ORDER_CHANGED", message: expect.any(String), parts: ["items"] }));
  expect(writes).toEqual([]);
});

test("saves a customer edit even though the items revision changed", async () => {
  const loaded = order();
  const input = request(loaded, { customer: { value: null } });
  const changed = order({ items: [item(3, "Traje", { Talla: "S" }, 2, 89), item(4, "Traje", { Talla: "M" }, 1, 89), item(5, "Deadpool", { Talla: "M" }, 1, 120)] as never });
  const { deps, writes } = dependencies({ current: changed });
  expect(await editOrder(input, access, deps)).toMatchObject({ success: true, data: { applied: ["customer"], order: { buyer: { contactId: id(50), name: null, phone: null } } } });
  expect(writes).toEqual(["customer"]);
});

test("saves while a payment was voided since the view loaded", async () => {
  const loaded = order();
  const input = request(loaded, { items: { lines: deadpoolTwo } });
  const { deps } = dependencies({ current: order({ payments: [] }) });
  expect(await editOrder(input, access, deps)).toMatchObject({ success: true, data: { order: { payments: [], itemsTotal: money(418) } } });
});

test("edits the items of an order whose stock was deducted and publishes the deducted units of the deleted lines", async () => {
  const loaded = order();
  const input = request(loaded, { items: { lines: lines(line(3, 1), line(4, 1)) } });
  const stored = order({ stockDeducted: true, stockDeductedAt: at, items: [item(3, "Traje", { Talla: "S" }, 1, 89), item(4, "Traje", { Talla: "M" }, 1, 89), item(5, "Deadpool", { Talla: "M" }, 1, 120)]
    .map((entry) => ({ ...entry, stockDeductedQuantity: entry.quantity })) as never });
  const { deps, writes, publishStockEvent } = dependencies({ current: stored });
  expect(await editOrder(input, access, deps)).toMatchObject({ success: true });
  expect(writes).toEqual(["items"]);
  expect(publishStockEvent).toHaveBeenCalledWith(expect.objectContaining({ returns: [{ variantId: variantOf(5), quantity: 1 }] }));
});

test("answers the pending part of an adjusted order as partial_waiting and serves waiting orders when units went back", async () => {
  const loaded = order();
  const input = request(loaded, { items: { lines: lines(line(3, 1), line(4, 1)) } });
  const stored = order({ stockDeducted: true, stockDeductedAt: at, items: [item(3, "Traje", { Talla: "S" }, 1, 89), item(4, "Traje", { Talla: "M" }, 1, 89), item(5, "Deadpool", { Talla: "M" }, 1, 120)]
    .map((entry) => ({ ...entry, stockDeductedQuantity: entry.quantity })) as never });
  const { deps, publishStockEvent, publishStockIncreased } = dependencies({ current: stored });
  publishStockEvent.mockResolvedValue(ok({ kind: "adjusted", warehouseId: "w" as never, returnedUnits: 1, deductedUnits: 0, pending: [{ variantId: variantOf(4), available: 0 as never }],
    deductedByVariant: new Map(), returnedVariantIds: [variantOf(5)] }));
  const result = await editOrder(input, access, deps);
  expect(result).toMatchObject({ success: true, data: { stockDue: { kind: "partial_waiting", shortItems: [{ variantId: variantOf(4) }] } } });
  expect(publishStockIncreased).toHaveBeenCalledWith("w", [variantOf(5)]);
});

test("rolls the edit back when the listener could not settle the stock of a deducted order", async () => {
  const loaded = order();
  const input = request(loaded, { items: { lines: lines(line(3, 1), line(4, 1)) } });
  const { deps, publishStockEvent } = dependencies({ current: order({ stockDeducted: true, stockDeductedAt: at }) });
  publishStockEvent.mockResolvedValue(ok({ kind: "failed", stage: "deduct_stock", errorCode: "STATEMENT_TIMEOUT" }));
  expect(await editOrder(input, access, deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

test("refuses clearing the customer of a buyer-confirmed order and writes nothing", async () => {
  const confirmed = order({ checkoutEnabledAt: at, checkoutConfirmedAt: at });
  const { deps, writes, publishStockEvent } = dependencies({ current: confirmed });
  expect(await editOrder(request(confirmed, { customer: { value: null } }), access, deps)).toMatchObject({ success: false, error: { code: "CUSTOMER_REQUIRED" } });
  expect(writes).toEqual([]);
  expect(publishStockEvent).not.toHaveBeenCalled();
});

test("refuses the whole edit when it clears the customer of a buyer-confirmed order, even with other parts", async () => {
  const confirmed = order({ checkoutEnabledAt: at, checkoutConfirmedAt: at });
  const { deps, writes } = dependencies({ current: confirmed });
  expect(await editOrder(request(confirmed, { items: { lines: deadpoolTwo }, customer: { value: null } }), access, deps)).toMatchObject({ success: false, error: { code: "CUSTOMER_REQUIRED" } });
  expect(writes).toEqual([]);
});

test("changes the customer of a buyer-confirmed order to another customer", async () => {
  const confirmed = order({ checkoutEnabledAt: at, checkoutConfirmedAt: at });
  const { deps, writes } = dependencies({ current: confirmed });
  expect(await editOrder(request(confirmed, { customer: { value: { name: "Marta", phone: "+51999000111" } } }), access, deps))
    .toMatchObject({ success: true, data: { applied: ["customer"], order: { buyer: { name: "Marta", phone: "+51999000111" } } } });
  expect(writes).toEqual(["customer"]);
});

const ruc = { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Benavides 1555, Miraflores, Lima" } as const;

test("saves the customer with its billing data, and an unchanged repeat writes nothing", async () => {
  const stored = order();
  const { deps, writes } = dependencies({ current: stored });
  const input = request(stored, { customer: { value: { name: "Marta", phone: "+51999000111" }, billing: ruc } });
  expect(await editOrder(input, access, deps)).toMatchObject({ success: true, data: { applied: ["customer"], order: { billing: ruc, buyer: { name: "Marta" } } } });
  expect(writes).toEqual(["customer", "billing"]);
  const { deps: again, writes: none } = dependencies({ current: { ...stored, buyer: { contactId: null, name: "Marta", phone: "+51999000111" }, billing: ruc } });
  expect(await editOrder(input, access, again)).toMatchObject({ success: true, data: { applied: [] } });
  expect(none).toEqual([]);
});

test("changes only the billing data when the name and phone stay, and leaves it alone when the request omits it", async () => {
  const stored = order({ billing: ruc });
  const { deps, writes, saveOrderBilling } = dependencies({ current: stored });
  const same = { name: stored.buyer?.name ?? "", phone: stored.buyer?.phone ?? "" };
  expect(await editOrder(request(stored, { customer: { value: same.name ? same : null, billing: null } }), access, deps)).toMatchObject({ success: true, data: { applied: ["customer"], order: { billing: null } } });
  expect(saveOrderBilling).toHaveBeenCalledWith(stored.id, stored.companyId, null);
  writes.length = 0;
  const { deps: other, writes: otherWrites } = dependencies({ current: stored });
  expect(await editOrder(request(stored, { customer: { value: { name: "Marta", phone: "+51999000111" } } }), access, other)).toMatchObject({ success: true, data: { order: { billing: ruc } } });
  expect(otherWrites).toEqual(["customer"]);
});

test("saves only the customer of a shipped order", async () => {
  const loaded = order();
  const shipped = order({ deliveryStatus: "shipped", shippedAt: at, stockDeducted: true, stockDeductedAt: at });
  const { deps, publishStockEvent, writes } = dependencies({ current: shipped });
  expect(await editOrder(request(loaded, { customer: { value: { name: "Marta", phone: "+51999000111" } } }), access, deps)).toMatchObject({ success: true, data: { applied: ["customer"] } });
  expect(await editOrder(request(loaded, { items: { lines: deadpoolTwo } }), access, deps)).toMatchObject({ success: false, error: { code: "DELIVERY_LOCKED" } });
  expect(writes).toEqual(["customer"]);
  expect(publishStockEvent).not.toHaveBeenCalled();
});

test("answers VARIANT_NOT_FOUND for a new variant that is no longer sellable and writes nothing", async () => {
  const stored = order();
  const { deps, writes } = dependencies({ current: stored }, { findSellableVariants: async () => ok([]) });
  expect(await editOrder(request(stored, { items: { lines: lines(line(3, 1), line(9, 1)) } }), access, deps))
    .toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", variantId: variantOf(9) } });
  expect(writes).toEqual([]);
});

test("answers TOTAL_CHANGED with the current price when a replaced delivery was requoted", async () => {
  const stored = order();
  const changed = { code: "TOTAL_CHANGED" as const, message: "Price changed", currentPrice: money(12) };
  const { deps, writes } = dependencies({ current: stored }, { resolveRatedDelivery: async () => err(changed as never) });
  expect(await editOrder(request(stored, { delivery: { change: replaceEdit(10) } }), access, deps)).toEqual(err(changed));
  expect(writes).toEqual([]);
});

test("does not quote an amended delivery", async () => {
  const stored = withHome();
  const { deps, resolveRatedDelivery } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { delivery: { change: amendEdit } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["delivery"], order: { deliveryCost: money(10), deliveryCharge: money(10), extraFeeCharge: money(0), total: money(308),
    delivery: { recipient: { name: "Ana Pérez" }, recordedBy: { kind: "seller" } } } } });
  expect(resolveRatedDelivery).not.toHaveBeenCalled();
});

test("keeps a null cost when the recipient is amended", async () => {
  const stored = withHome({ delivery: { ...home, pricing: { ...pricing, deliveryPayment: "at_destination" } }, deliveryCost: null, deliveryCharge: money(0), total: money(298) });
  const { deps } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { delivery: { change: amendEdit } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { order: { deliveryCost: null, deliveryCharge: money(0), total: money(298), delivery: { recipient: { name: "Ana Pérez" } } } } });
});

test("publishes order_edited once when items and delivery change", async () => {
  const stored = order();
  const { deps, publishStockEvent } = dependencies({ current: stored });
  await editOrder(request(stored, { items: { lines: deadpoolTwo }, delivery: { change: replaceEdit() } }), access, deps);
  expect(publishStockEvent).toHaveBeenCalledTimes(1);
  expect(publishStockEvent).toHaveBeenCalledWith({ companyId: access.companyId, orderId: stored.id, userId: access.userId });
});

test("publishes nothing for a customer-only edit", async () => {
  const stored = order();
  const { deps, publishStockEvent } = dependencies({ current: stored });
  await editOrder(request(stored, { customer: { value: null } }), access, deps);
  expect(publishStockEvent).not.toHaveBeenCalled();
});

test("returns the order deducted when the edit covers the total and stock fits", async () => {
  const stored = order();
  const deductedAt = new Date("2026-09-29T13:00:00Z");
  const { deps } = dependencies({ current: stored }, { publishStockEvent: async () => ok({ kind: "deducted", stock: new Map(), deductedAt, warehouseId: "w" as never }) });
  const result = await editOrder(request(stored, { items: { lines: lines(line(5, 1)) } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { order: { stockDeducted: true, stockDeductedAt: deductedAt, total: money(120) }, stockDue: null } });
});

test("returns the order waiting when the edit covers the total and stock is short", async () => {
  const stored = order();
  const shortItems = [{ variantId: variantOf(5), required: 1, available: 0 }] as never;
  const { deps } = dependencies({ current: stored }, { publishStockEvent: async () => ok({ kind: "short", shortItems }) });
  expect(await editOrder(request(stored, { items: { lines: lines(line(5, 1)) } }), access, deps))
    .toMatchObject({ success: true, data: { order: { stockDeducted: false }, stockDue: { kind: "waiting" } } });
});

test("never changes, voids or removes a payment", async () => {
  const stored = order();
  const { deps, saveItemChanges } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { items: { lines: lines(line(5, 1)) } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { order: { payments: [payment] } } });
  expect(saveItemChanges.mock.calls[0]?.[0].payments).toEqual([payment]);
});

test("succeeds without writes when the same final state is sent twice", async () => {
  const stored = order();
  const input = request(stored, { items: { lines: deadpoolTwo } });
  const first = await editOrder(input, access, dependencies({ current: stored }).deps);
  if (!first.success) throw new Error("Expected the first save");
  const second = dependencies({ current: first.data.order });
  expect(await editOrder(input, access, second.deps)).toMatchObject({ success: true, data: { applied: [], order: { itemsTotal: money(418) } } });
  expect(second.writes).toEqual([]);
  expect(second.publishStockEvent).not.toHaveBeenCalled();
});

test("succeeds without writes when the repeated edit had deducted the stock", async () => {
  const stored = order();
  const input = request(stored, { items: { lines: deadpoolTwo } });
  const first = await editOrder(input, access, dependencies({ current: stored }).deps);
  if (!first.success) throw new Error("Expected the first save");
  const deducted = { ...first.data.order, stockDeducted: true, stockDeductedAt: at, deliveryStatus: "shipped" as const, shippedAt: at };
  const second = dependencies({ current: deducted });
  expect(await editOrder(input, access, second.deps)).toMatchObject({ success: true, data: { applied: [] } });
  expect(second.writes).toEqual([]);
});

test("refuses a request without parts and a missing or foreign order", async () => {
  const { deps } = dependencies({ current: null });
  expect(await editOrder({ orderId: id(1) as OrderId }, access, deps)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  const stored = order();
  expect(await editOrder(request(stored, { customer: { value: null } }), access, deps)).toMatchObject({ success: false, error: { code: "ORDER_NOT_FOUND" } });
});

const lock = { saleDocumentId: id(70), status: "issued" } as const;

test("saves an items edit of an order with a live sale document and keeps its tax submission lock", async () => {
  const stored = withHome({ taxSubmissionLock: lock });
  const { deps, writes } = dependencies({ current: stored });
  expect(await editOrder(request(stored, { items: { lines: deadpoolTwo } }), access, deps)).toMatchObject({ success: true, data: { applied: ["items"], order: { taxSubmissionLock: lock } } });
  expect(writes).toEqual(["items"]);
});

test("saves a delivery replacement of an order with a live sale document with a new quote", async () => {
  const stored = withHome({ taxSubmissionLock: lock });
  const { deps, writes, resolveRatedDelivery } = dependencies({ current: stored });
  expect(await editOrder(request(stored, { delivery: { change: replaceEdit() } }), access, deps)).toMatchObject({ success: true, data: { applied: ["delivery"], order: { taxSubmissionLock: lock } } });
  expect(writes).toEqual(["delivery"]);
  expect(resolveRatedDelivery).toHaveBeenCalledTimes(1);
});

test("an order issued without a delivery gets one through the web edit", async () => {
  const stored = order({ taxSubmissionLock: lock });
  const { deps, writes } = dependencies({ current: stored });
  expect(await editOrder(request(stored, { delivery: { change: replaceEdit() } }), access, deps)).toMatchObject({ success: true, data: { applied: ["delivery"], order: { taxSubmissionLock: lock } } });
  expect(writes).toEqual(["delivery"]);
});

test("accepts a recipient and address amendment of an order with a live sale document", async () => {
  const stored = withHome({ taxSubmissionLock: lock });
  const { deps, writes } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: { name: "Marta", phone: "+51999000111" } }, delivery: { change: amendEdit } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["customer", "delivery"], order: { taxSubmissionLock: lock, deliveryCharge: money(10), extraFeeCharge: money(0), delivery: { recipient: { name: "Ana Pérez" } } } } });
  expect(writes).toEqual(["customer", "delivery"]);
});

test("a replayed items edit of an order with a live sale document writes nothing because the applied part is dropped first", async () => {
  const stored = withHome({ taxSubmissionLock: lock });
  const { deps, writes } = dependencies({ current: stored });
  expect(await editOrder(request(stored, { items: { lines: lines(line(3, 1), line(4, 1), line(5, 1)) } }), access, deps)).toMatchObject({ success: true, data: { applied: [] } });
  expect(writes).toEqual([]);
});

test("an order with a live sale document answers ORDER_CANCELLED to an items edit once cancelled", async () => {
  const stored = withHome({ taxSubmissionLock: lock, cancelled: true, cancelledAt: new Date("2026-10-01") });
  const { deps } = dependencies({ current: stored });
  expect(await editOrder(request(stored, { items: { lines: deadpoolTwo } }), access, deps)).toMatchObject({ success: false, error: { code: "ORDER_CANCELLED" } });
});

// Customer link. Carla Ríos (+51977909427) and Rosa Díaz (+51988111222) are real customers; the empty one belongs to the WhatsApp contact of a chat order.
const tiedTo = (customer: Customer, overrides: Partial<OrderAggregate> = {}) =>
  order({ customerId: customer.id, buyer: { contactId: null, name: customer.name, phone: customer.phone }, ...overrides });
const chatOrder = (overrides: Partial<OrderAggregate> = {}) =>
  order({ customerId: emptyContactCustomer.id, buyer: { contactId: id(50) as ContactId, name: null, phone: null }, ...overrides });
const value = (name: string, phone: string) => ({ name, phone }) as never;
const existing = (customer: Customer) => ({ kind: "existing", customerId: customer.id }) as const;
const dni = { type: "national_id", number: "45678912" } as unknown as CustomerDocument;

test("a changed phone corrects the same customer", async () => {
  const stored = tiedTo(carla);
  const { deps, store, setOrderCustomer } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value("Carla Ríos", "+51977000111") } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["customer"], customerEvents: [{ kind: "identity_updated", customerId: carla.id, written: ["phone"] }], order: { buyer: { phone: "+51977000111" } } } });
  expect(store.rows.get(carla.id)).toMatchObject({ name: "Carla Ríos", phone: "+51977000111" });
  expect(setOrderCustomer).not.toHaveBeenCalled();
});

test("a changed phone owned by another customer fails with PHONE_BELONGS_TO_OTHER_CUSTOMER and writes nothing", async () => {
  const stored = tiedTo(carla);
  const { deps, store, writes, setOrderCustomer, rememberOrderDetails } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { items: { lines: deadpoolTwo }, customer: { value: value("Carla Ríos", rosa.phone!) } }), access, deps);
  expect(result).toEqual(err({ code: "PHONE_BELONGS_TO_OTHER_CUSTOMER", message: expect.any(String), customer: { id: rosa.id, name: "Rosa Díaz" } }));
  expect(writes).toEqual([]);
  expect(setOrderCustomer).not.toHaveBeenCalled();
  expect(rememberOrderDetails).not.toHaveBeenCalled();
  expect(store.rows.get(carla.id)).toEqual(carla);
});

test("Pago favorito alone sets it on the order's customer and counts as a saved customer part, and a repeat writes nothing", async () => {
  const stored = tiedTo(carla);
  const { deps, store, writes } = dependencies({ current: stored });
  const input = request(stored, { customer: { value: value("Carla Ríos", carla.phone!), favoritePaymentMethodId: yape } });
  expect(await editOrder(input, access, deps)).toMatchObject({ success: true, data: { applied: ["customer"], customerEvents: [{ kind: "favorite_payment_method_set", customerId: carla.id, cleared: false }] } });
  expect(store.rows.get(carla.id)?.favoritePaymentMethodId).toBe(yape);
  expect(writes).toEqual([]);
  expect(await editOrder(input, access, deps)).toMatchObject({ success: true, data: { applied: [], customerEvents: [] } });
});

test("Pago favorito goes on the customer the order moves to, not on the previous one", async () => {
  const stored = tiedTo(carla);
  const { deps, store } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value(rosa.name!, rosa.phone!), target: existing(rosa), favoritePaymentMethodId: bcp } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["customer"] } });
  expect([store.rows.get(carla.id)?.favoritePaymentMethodId, store.rows.get(rosa.id)?.favoritePaymentMethodId]).toEqual([null, bcp]);
});

test("null removes the Pago favorito", async () => {
  const stored = tiedTo(carla);
  const { deps, store } = dependencies({ current: stored }, {}, [{ ...carla, favoritePaymentMethodId: yape }, rosa, emptyContactCustomer]);
  const result = await editOrder(request(stored, { customer: { value: value("Carla Ríos", carla.phone!), favoritePaymentMethodId: null } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { customerEvents: [{ kind: "favorite_payment_method_set", cleared: true }] } });
  expect(store.rows.get(carla.id)?.favoritePaymentMethodId).toBeNull();
});

test("a Pago favorito that is not a current method of the company refuses the whole edit", async () => {
  const stored = tiedTo(carla);
  const { deps, store } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value("Carla Ríos", "+51977000111"), favoritePaymentMethodId: id(399) as FavoritePaymentMethodId } }), access, deps);
  expect(result).toEqual(err({ code: "PAYMENT_METHOD_NOT_FOUND", message: expect.any(String) }));
  expect(store.rows.get(carla.id)?.favoritePaymentMethodId).toBeNull();
});

test("assigning a customer whose name and phone equal the copy still moves the order", async () => {
  const stored = tiedTo(carla, { buyer: { contactId: null, name: rosa.name, phone: rosa.phone } });
  const { deps, store, setOrderCustomer } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value(rosa.name!, rosa.phone!), target: existing(rosa) } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["customer"], customerEvents: [{ kind: "assigned", fromCustomerId: carla.id, toCustomerId: rosa.id, target: "existing" }] } });
  expect(setOrderCustomer).toHaveBeenCalledWith(stored.id, stored.companyId, rosa.id);
  expect([store.rows.get(carla.id), store.rows.get(rosa.id)]).toEqual([carla, rosa]);
});

test("a correction sent with the revision from before another seller moved the order fails with ORDER_CHANGED", async () => {
  const loaded = tiedTo(carla);
  const input = request(loaded, { customer: { value: value("Carla Ríos", "+51977000111") } });
  const movedByAnother = tiedTo(rosa, { buyer: loaded.buyer });
  const { deps, store, writes, setOrderCustomer } = dependencies({ current: movedByAnother });
  expect(await editOrder(input, access, deps)).toEqual(err({ code: "ORDER_CHANGED", message: expect.any(String), parts: ["customer"] }));
  expect(writes).toEqual([]);
  expect(setOrderCustomer).not.toHaveBeenCalled();
  expect(store.identityLocks).toEqual([]);
  expect([store.rows.get(carla.id), store.rows.get(rosa.id)]).toEqual([carla, rosa]);
});

test("assigning a customer moves the order, records its current delivery and billing on the new customer and writes neither identity", async () => {
  const stored = withHome({ customerId: carla.id, buyer: { contactId: null, name: carla.name, phone: carla.phone }, billing: ruc });
  const { deps, store, setOrderCustomer, rememberOrderDetails } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value(rosa.name!, rosa.phone!), target: existing(rosa) } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["customer"] } });
  expect(setOrderCustomer).toHaveBeenCalledWith(stored.id, stored.companyId, rosa.id);
  expect(rememberOrderDetails).toHaveBeenCalledWith({ customerId: rosa.id, homeDelivery: { districtCode: "150101", address: "Av. Lima 123" }, billing: ruc });
  expect(store.identityLocks).toEqual([]);
  expect([store.rows.get(carla.id), store.rows.get(rosa.id)]).toEqual([carla, rosa]);
});

test("saving only billing writes no customer name or phone and records the last billing", async () => {
  const stored = tiedTo(carla);
  const { deps, store, rememberOrderDetails } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value(carla.name!, carla.phone!), billing: ruc } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["customer"], customerEvents: [] } });
  expect(store.identityLocks).toEqual([]);
  expect(store.rows.get(carla.id)).toEqual(carla);
  expect(rememberOrderDetails).toHaveBeenCalledWith({ customerId: carla.id, billing: ruc });
});

test("typing name and phone on an order without customer resolves it by phone", async () => {
  const stored = order({ buyer: null });
  const { deps, store, setOrderCustomer } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value("Marta", rosa.phone!) } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { customerEvents: [{ kind: "resolved", customerId: rosa.id, outcome: "matched_phone" }] } });
  expect(setOrderCustomer).toHaveBeenCalledWith(stored.id, stored.companyId, rosa.id);
  expect(store.rows.get(rosa.id)).toEqual(rosa);
});

test("emptying a chat order returns it to the contact's customer", async () => {
  const stored = chatOrder({ customerId: carla.id, buyer: { contactId: id(50) as ContactId, name: carla.name, phone: carla.phone } });
  const { deps, setOrderCustomer, ensureCustomerForContact, rememberOrderDetails } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: null } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { order: { buyer: { contactId: id(50), name: null, phone: null } } } });
  expect(ensureCustomerForContact).toHaveBeenCalledWith(id(50));
  expect(setOrderCustomer).toHaveBeenCalledWith(stored.id, stored.companyId, emptyContactCustomer.id);
  expect(rememberOrderDetails).not.toHaveBeenCalled();

  const plain = tiedTo(carla);
  const second = dependencies({ current: plain });
  expect(await editOrder(request(plain, { customer: { value: null } }), access, second.deps)).toMatchObject({ success: true });
  expect(second.setOrderCustomer).toHaveBeenCalledWith(plain.id, plain.companyId, null);
});

test("Nuevo cliente in Cambiar cliente moves the order to a new customer and leaves the previous one unchanged", async () => {
  const stored = tiedTo(carla);
  const { deps, store, setOrderCustomer, rememberOrderDetails } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value("Luis Paredes", "+51911222333"), target: { kind: "new", document: null } } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { customerEvents: [{ kind: "resolved", outcome: "created" }, { kind: "assigned", fromCustomerId: carla.id, target: "new" }] } });
  const created = [...store.rows.values()].find((customer) => customer.name === "Luis Paredes");
  expect(created).toMatchObject({ phone: "+51911222333" });
  expect(setOrderCustomer).toHaveBeenCalledWith(stored.id, stored.companyId, created!.id);
  expect(rememberOrderDetails).not.toHaveBeenCalledWith(expect.objectContaining({ customerId: carla.id }));
  expect(store.rows.get(carla.id)).toEqual(carla);
});

test("Nuevo cliente with a document on a phone-only match adds the document", async () => {
  const stored = tiedTo(carla);
  const { deps, store } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value("Rosa", rosa.phone!), target: { kind: "new", document: dni } } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { customerEvents: [{ kind: "resolved", customerId: rosa.id, outcome: "document_added" }, { kind: "assigned", toCustomerId: rosa.id }] } });
  expect(store.rows.get(rosa.id)).toEqual({ ...rosa, document: dni });
});

test("picking a customer for a chat order on an empty contact customer moves the contact", async () => {
  const stored = chatOrder();
  const { deps, moveContactToCustomer, setOrderCustomer } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value(carla.name!, carla.phone!), target: existing(carla) } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { customerEvents: [{ kind: "assigned" }, { kind: "contact_moved", contactId: id(50), fromCustomerId: emptyContactCustomer.id, toCustomerId: carla.id, moved: true }] } });
  expect(setOrderCustomer).toHaveBeenCalledWith(stored.id, stored.companyId, carla.id);
  expect(moveContactToCustomer).toHaveBeenCalledWith({ contactId: id(50), from: emptyContactCustomer.id, to: carla.id });
});

test("Nuevo cliente on a chat order on an empty contact customer fills it when nothing matches", async () => {
  const stored = chatOrder();
  const { deps, store, setOrderCustomer, moveContactToCustomer } = dependencies({ current: stored });
  const result = await editOrder(request(stored, { customer: { value: value("Luis Paredes", "+51911222333"), target: { kind: "new", document: null } } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { customerEvents: [{ kind: "resolved", customerId: emptyContactCustomer.id, outcome: "filled_empty" }, { kind: "assigned" }] } });
  expect(store.rows.get(emptyContactCustomer.id)).toMatchObject({ name: "Luis Paredes", phone: "+51911222333" });
  expect(setOrderCustomer).not.toHaveBeenCalled();
  expect(moveContactToCustomer).not.toHaveBeenCalled();
});

test("an edit with only item parts takes no contact lock", async () => {
  const stored = chatOrder();
  const { deps, calls, findOrderContact } = dependencies({ current: stored });
  expect(await editOrder(request(stored, { items: { lines: deadpoolTwo } }), access, deps)).toMatchObject({ success: true, data: { applied: ["items"] } });
  expect(findOrderContact).not.toHaveBeenCalled();
  expect(calls).toEqual(["findOrderForUpdate"]);

  const customer = dependencies({ current: stored });
  await editOrder(request(stored, { customer: { value: value(carla.name!, carla.phone!), target: existing(carla) } }), access, customer.deps);
  expect(customer.calls).toEqual(["lockContact", "findOrderForUpdate"]);
});

test("saving an old order without changing name or phone keeps the customer's newer phone", async () => {
  const newer = { ...carla, phone: "+51977000999" as CustomerPhone };
  const stored = tiedTo(carla); // the order copy still holds the older phone
  const { deps, store } = dependencies({ current: stored }, {}, [newer, rosa]);
  const result = await editOrder(request(stored, { customer: { value: value(carla.name!, carla.phone!), billing: ruc } }), access, deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["customer"] } });
  expect(store.rows.get(carla.id)).toEqual(newer);
});

test("the returned order carries the new customer link, so its customer revision equals a fresh read of the stored order", async () => {
  const cases: [string, OrderAggregate, Record<string, unknown>, CustomerId | null][] = [
    ["assign", tiedTo(carla), { value: value(rosa.name!, rosa.phone!), target: existing(rosa) }, rosa.id],
    ["Nuevo cliente", tiedTo(carla), { value: value("Luis Paredes", "+51911222333"), target: { kind: "new", document: null } }, null],
    ["resolution", order({ buyer: null }), { value: value("Marta", rosa.phone!) }, rosa.id],
    ["emptying a chat order", chatOrder({ customerId: carla.id, buyer: { contactId: id(50) as ContactId, name: carla.name, phone: carla.phone } }), { value: null }, emptyContactCustomer.id],
  ];
  for (const [, stored, part, expected] of cases) {
    const { deps, setOrderCustomer } = dependencies({ current: stored });
    const result = await editOrder(request(stored, { customer: part }), access, deps);
    if (!result.success) throw new Error(result.error.message);
    const linked = setOrderCustomer.mock.calls[0]?.[2];
    expect(linked).toBeDefined();
    if (expected) expect(linked).toBe(expected);
    expect(result.data.order.customerId).toBe(linked);
    expect(orderRevisions(result.data.order).customer).toBe(orderRevisions({ ...stored, buyer: result.data.order.buyer, customerId: linked }).customer);
  }
});

// Manual discounts and the sellers' cap. «Polo» sizes M (3) and L (4) are one product, «Gorra» (5) another; all at S/ 100.00.
const promotion = { id: id(700), name: "Semana", value: { kind: "percent" as const, percent: 20 } };
const percent = (value: number) => ({ kind: "percent" as const, percent: value });
const off = (value: number) => ({ kind: "amount" as const, amount: money(value) });
const boss = { userId: "admin", name: "Rita" };
const polo = (n: number, extras: Partial<OrderItem> = {}) => ({ ...item(n, "Polo", {}, 1, 100), ...extras });
/** A line that entered with the 20% promotion and, when `manual` is given, also has a discount by hand. */
const promoted = (manual?: number) => polo(3, { unitPrice: money(100 - (manual ?? 20)), subtotal: money(100 - (manual ?? 20)),
  discounts: { regularUnitPrice: money(100), promotion, manual: manual ? { value: percent(manual), reason: null, givenBy: boss } : null, orderShare: money(0) } });
const orderDiscounted = (amount: number) => order({ items: [polo(3), polo(5)] as never, payments: [], itemsTotal: money(200), total: money(200 - amount),
  discounts: { order: { value: off(amount), reason: null, givenBy: boss, amount: money(amount) }, freeDelivery: null } });
const plain = () => order({ items: [polo(3)] as never, payments: [], itemsTotal: money(100), total: money(100) });
const seller = { ...access, discountAuthority: "capped" as const };
const sizes = { findSellableVariants: async () => ok([sellable(3, 100), sellable(4, 100), sellable(5, 100)]),
  findProductIdsOfVariants: async () => ok(new Map([[variantOf(3), id(801)], [variantOf(4), id(801)], [variantOf(5), id(802)]]) as never) };
const given = (n: number, quantity: number, value: ReturnType<typeof percent> | ReturnType<typeof off> | null): OrderLineRequest =>
  ({ ...line(n, quantity), discount: value && { value, reason: null } });
const editItems = (stored: OrderAggregate, entries: OrderLineRequest[], orderDiscount?: ReturnType<typeof percent> | ReturnType<typeof off> | null) =>
  request(stored, { items: { lines: lines(...entries), ...orderDiscount === undefined ? {} : { orderDiscount: orderDiscount && { value: orderDiscount, reason: null } } } });
const save = (stored: OrderAggregate, input: EditOrderInput, who: typeof access | typeof seller = access, cap: number | null = null,
  overrides: Partial<EditOrderDependencies> = {}) => editOrder(input, who, dependencies({ current: stored }, { ...sizes, sellerDiscountCap: async () => ok(cap), ...overrides }).deps);
const refusedFor = (code: string, extras: Record<string, unknown> = {}) => ({ success: false, error: { code, ...extras } });
const saved = (lineValues: Record<string, unknown>[], extras: Record<string, unknown> = {}) => ({ success: true, data: { order: { items: lineValues, ...extras } } });

test("removing a manual discount returns to the promotion the line entered with", async () => {
  const stored = order({ items: [promoted(30)] as never, payments: [], itemsTotal: money(70), total: money(70) });
  expect(await save(stored, editItems(stored, [given(3, 1, null)]))).toMatchObject(saved([{ unitPrice: money(80), discounts: { manual: null, promotion } }]));
});

test("another size of a product already in the order keeps its promotion", async () => {
  const stored = order({ items: [promoted()] as never, payments: [], itemsTotal: money(80), total: money(80) });
  expect(await save(stored, editItems(stored, [line(3, 3), line(4, 1)])))
    .toMatchObject(saved([{ unitPrice: money(80), quantity: 3 }, { unitPrice: money(80), discounts: { promotion } }], { total: money(320) }));
});

test("a size replaced in an edit does not keep the manual discount", async () => {
  const stored = order({ items: [promoted(30)] as never, payments: [], itemsTotal: money(70), total: money(70) });
  expect(await save(stored, editItems(stored, [line(4, 1)]))).toMatchObject(saved([{ unitPrice: money(80), discounts: { manual: null, promotion } }]));
  expect(await save(stored, editItems(stored, [given(4, 1, percent(30))]), seller, 10)).toMatchObject(refusedFor("SELLER_DISCOUNT_LIMIT", { cause: "given" }));
});

test("a new product in an edit takes the active promotion", async () => {
  const stored = plain();
  const activePromotions = async () => ok(new Map([[id(802), [promotion]]]) as never);
  expect(await save(stored, editItems(stored, [line(3, 1), line(5, 1)]), access, null, { activePromotions }))
    .toMatchObject(saved([{ unitPrice: money(100) }, { unitPrice: money(80), discounts: { promotion } }]));
  expect(await save(stored, editItems(stored, [line(3, 1), line(5, 1)]))).toMatchObject(saved([{ unitPrice: money(100) }, { unitPrice: money(100) }]));
});

test("an unchanged discount keeps who gave it and a new value takes the person who saves", async () => {
  const stored = order({ items: [promoted(30)] as never, payments: [], itemsTotal: money(70), total: money(70) });
  expect(await save(stored, editItems(stored, [given(3, 2, percent(30))]))).toMatchObject(saved([{ discounts: { manual: { givenBy: boss } } }]));
  expect(await save(stored, editItems(stored, [given(3, 1, percent(40))])))
    .toMatchObject(saved([{ discounts: { manual: { givenBy: { userId: "seller", name: "Ana" } } } }]));
});

test("a discount that leaves the products at zero is refused", async () => {
  const stored = plain();
  expect(await save(stored, editItems(stored, [line(3, 1)], percent(100)))).toMatchObject(refusedFor("INVALID_DISCOUNT"));
  expect(await save(stored, editItems(stored, [line(3, 1)], off(100)))).toMatchObject(refusedFor("DISCOUNTS_COVER_PRODUCTS"));
  expect(await save(stored, editItems(stored, [given(3, 1, percent(100))]))).toMatchObject(refusedFor("DISCOUNTS_COVER_PRODUCTS"));
  expect(await save(stored, editItems(stored, [given(3, 1, percent(100)), line(5, 1)]))).toMatchObject(saved([{ unitPrice: money(0) }, { unitPrice: money(100) }]));
});

test("a percentage equal to the cap never fails by rounding", async () => {
  const stored = order({ items: [item(3, "Polo", {}, 3, 0.35)] as never, payments: [], itemsTotal: money(1.05), total: money(1.05) });
  expect(await save(stored, editItems(stored, [given(3, 3, percent(10))]), seller, 10)).toMatchObject({ success: true });
  expect(await save(stored, editItems(stored, [line(3, 3)], percent(10)), seller, 10)).toMatchObject({ success: true });
});

test("splitting a discount between product and order does not pass the cap", async () => {
  const stored = plain();
  expect(await save(stored, editItems(stored, [given(3, 1, off(5))], off(5)), seller, 10)).toMatchObject({ success: true });
  expect(await save(stored, editItems(stored, [given(3, 1, off(5))], off(6)), seller, 10))
    .toMatchObject(refusedFor("SELLER_DISCOUNT_LIMIT", { cause: "given", maximum: money(10), discounts: money(11) }));
});

test("an order already above the cap accepts a higher quantity and refuses a removal that weighs more", async () => {
  const stored = orderDiscounted(30);
  expect(await save(stored, editItems(stored, [line(3, 2), line(5, 1)]), seller, 10)).toMatchObject({ success: true });
  expect(await save(stored, editItems(stored, [line(3, 1)]), seller, 10)).toMatchObject(refusedFor("SELLER_DISCOUNT_LIMIT", { cause: "weighs_more", maximum: money(10) }));
});

test("without a cap a seller's removal is refused, and adding products passes", async () => {
  const stored = orderDiscounted(30);
  expect(await save(stored, editItems(stored, [line(3, 1)]), seller)).toMatchObject(refusedFor("SELLER_DISCOUNT_LIMIT", { cause: "weighs_more", maximum: null }));
  expect(await save(stored, editItems(stored, [line(3, 1)], null), seller)).toMatchObject({ success: true });
  expect(await save(stored, editItems(stored, [line(3, 1), line(5, 1), line(4, 1)]), seller)).toMatchObject({ success: true });
});

test("without a cap a seller lowers or removes a discount and cannot raise it", async () => {
  const stored = orderDiscounted(30);
  const both = [line(3, 1), line(5, 1)];
  expect(await save(stored, editItems(stored, both, off(20)), seller)).toMatchObject({ success: true });
  expect(await save(stored, editItems(stored, both, null), seller)).toMatchObject({ success: true });
  expect(await save(stored, editItems(stored, both, off(31)), seller)).toMatchObject(refusedFor("SELLER_DISCOUNT_LIMIT", { cause: "given" }));
});

test("an edit that loses the free delivery is refused with the reason and the amounts, or charged when accepted", async () => {
  const terms = { id: id(710), name: "Envío gratis", minimum: money(100), zones: { kind: "all" as const } };
  const stored = order({ items: [item(3, "Polo", {}, 1, 96), item(5, "Gorra", {}, 1, 40)] as never, payments: [], delivery: home, itemsTotal: money(136),
    deliveryCost: money(12), deliveryCharge: money(0), total: money(136), discounts: { order: null, freeDelivery: terms } });
  const { deps, writes } = dependencies({ current: stored }, { ...sizes, activeFreeDeliveries: async () => ok([terms]) });
  const removal = editItems(stored, [line(3, 1)]);
  expect(await editOrder({ ...removal, freeDeliveryLoss: "refuse" }, access, deps))
    .toMatchObject(refusedFor("FREE_DELIVERY_LOST", { reason: "minimum", minimum: money(100), products: money(96), deliveryCharge: money(12), total: money(108) }));
  expect(writes).toEqual([]);
  expect(await editOrder({ ...removal, freeDeliveryLoss: "accept" }, access, deps)).toMatchObject({ success: true, data: { order: { deliveryCharge: money(12), total: money(108) } } });
});

const day = (value: string) => value as DispatchDate;
const stated = (value: string | null) => ({ kind: "stated" as const, day: value === null ? null : day(value) });

test("moving the day keeps the delivery, its author, the price and the total, and publishes nothing", async () => {
  const stored = withHome({ scheduledDispatchDate: day("2026-12-29"), deliveryTransitDays: 2 });
  const f = dependencies({ current: stored });
  const result = await editOrder(request(stored, { delivery: { dispatch: stated("2027-01-05") } }), access, f.deps);
  expect(result).toMatchObject({ success: true, data: { applied: ["delivery"], order: { scheduledDispatchDate: "2027-01-05", deliveryTransitDays: 2,
    delivery: home, deliveryCost: money(10), total: money(308) } } });
  expect(f.writes).toEqual(["day"]);
  expect(f.publishStockEvent).not.toHaveBeenCalled();
  expect(f.readOptionDispatch).not.toHaveBeenCalled();
  expect(f.rememberOrderDetails).not.toHaveBeenCalled();
});

test("the day of an order without delivery is set, moved and cleared and the delivery stays undefined", async () => {
  for (const [before, after] of [[null, "2026-12-29"], ["2026-12-29", "2026-12-31"], ["2026-12-31", null]] as const) {
    const stored = order({ scheduledDispatchDate: before === null ? null : day(before), deliveryTransitDays: null });
    const f = dependencies({ current: stored });
    const result = await editOrder(request(stored, { delivery: { dispatch: stated(after) } }), access, f.deps);
    expect(result).toMatchObject({ success: true, data: { order: { scheduledDispatchDate: after, deliveryTransitDays: null, delivery: null } } });
    expect(f.writes).toEqual(["day"]);
  }
});

test("a day added to a delivery without transit time stores the copied one", async () => {
  const stored = withHome();
  const f = dependencies({ current: stored });
  f.readOptionDispatch.mockResolvedValue(ok({ days: [day("2026-12-29")], transitDays: 3 }));
  const result = await editOrder(request(stored, { delivery: { dispatch: stated("2026-12-29") } }), access, f.deps);
  expect(result).toMatchObject({ success: true, data: { order: { scheduledDispatchDate: "2026-12-29", deliveryTransitDays: 3 } } });
  expect(f.readOptionDispatch).toHaveBeenCalledWith(stored.companyId, home.method === "home" ? home.pricing.optionId : "");
});

test("stating the saved day alone changes nothing", async () => {
  const stored = order({ scheduledDispatchDate: day("2026-12-29") });
  const f = dependencies({ current: stored });
  const result = await editOrder(request(stored, { delivery: { dispatch: stated("2026-12-29") } }), access, f.deps);
  expect(result).toMatchObject({ success: true, data: { applied: [] } });
  expect(f.writes).toEqual([]);
});

test("a delivery part without a change or a day is refused", async () => {
  const stored = withHome();
  const f = dependencies({ current: stored });
  expect(await editOrder(request(stored, { delivery: {} }), access, f.deps)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(f.writes).toEqual([]);
});
