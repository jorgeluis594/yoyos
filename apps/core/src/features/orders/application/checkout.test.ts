import { peruPlaces } from "@shared/countries/peru/places";
import type { DistrictCode } from "@shared/locations";
import { orderStateMachine, parseDeliverySnapshot, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { DeductionOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { confirmCheckoutDelivery, type ConfirmCheckoutDeliveryDependencies, confirmOrderCheckout, enableOrderCheckout, getOrderCheckout, lookupCheckoutCustomer, type CheckoutCustomerDependencies, type CheckoutDependencies, type GetOrderCheckoutDependencies } from "@core/src/features/orders/application/checkout";
import { settleCheckoutCustomer } from "@core/src/features/customers/application/settle-customer";
import type { Customer, CustomerDocument, CustomerId, DocumentNumber, FavoritePaymentMethodId } from "@core/src/features/customers/domain/customer";
import type { OrderBilling } from "@shared/orders-billing";
import { parseBuyer, parseOrderNumber, type BuyerData, type CheckoutAccess, type CheckoutOrder } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, ContactId, OrderId, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { testBranchId } from "@core/tests/support/test-branch";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const access: CheckoutAccess = { companyId: uuid(1) as CompanyId, orderId: uuid(2) as OrderId };
const seller = { companyId: access.companyId, userId: "seller" as UserId };
const now = new Date("2026-10-05T00:00:00Z");
const parsedBuyer = parseBuyer({ name: "Ana", phone: "+51987654321" });
const number = parseOrderNumber(1001);
if (!parsedBuyer.success || !number.success) throw new Error("Invalid test data");
const buyer = parsedBuyer.data;
const total = { amount: 120, currency: "PEN" as const };
const base: CheckoutOrder = {
  ...access, id: access.orderId, companyName: "Store", number: number.data, buyer: null, customerId: null, billing: null,
  items: [{ id: uuid(3) as OrderItemId, variantId: uuid(4) as VariantId, productName: "Product", variantAttributes: {}, sku: null,
    quantity: 2 as PositiveInteger, unitPrice: { amount: 50, currency: "PEN" }, subtotal: { amount: 100, currency: "PEN" }, stockDeductedQuantity: 0 }],
  delivery: null, deliveryCost: { amount: 20, currency: "PEN" }, itemsTotal: { amount: 100, currency: "PEN" }, total, cancelled: false,
  checkoutEnabledAt: new Date("2020-01-01T00:00:00Z"), checkoutConfirmedAt: null, fromCatalog: false, taxSubmissionLock: null,
};

/** Customers in memory behind the real settle rules; `calls` shows which capabilities ran and in which order. */
function customersFixture(initial: readonly Customer[] = [], contactId: ContactId | null = null) {
  const customers = new Map<CustomerId, Customer>(initial.map((customer) => [customer.id, customer]));
  const calls: string[] = [];
  let created = 100;
  const moves: Array<{ contactId: ContactId; from: CustomerId; to: CustomerId }> = [];
  const orderCustomers: CustomerId[] = [];
  const billings: Array<OrderBilling | null> = [];
  const remembered: unknown[] = [];
  const all = () => [...customers.values()];
  const repository = {
    lockIdentity: async () => { calls.push("identity_lock"); return ok(null); },
    loadCandidates: async (query: { current: CustomerId | null; phone: string | null; document: CustomerDocument | null }) => ok({
      current: query.current ? customers.get(query.current) ?? null : null,
      byPhone: all().find((customer) => query.phone && customer.phone === query.phone) ?? null,
      byDocument: all().find((customer) => query.document && customer.document?.type === query.document.type && customer.document.number === query.document.number) ?? null }),
    insert: async (customer: Omit<Customer, "id" | "lastDelivery" | "lastBilling">) => {
      const saved = { ...customer, id: uuid(created++) as CustomerId, lastDelivery: null, lastBilling: null, favoritePaymentMethodId: null } as Customer;
      customers.set(saved.id, saved);
      calls.push("customer_insert");
      return ok(saved);
    },
    updateIdentity: async (id: CustomerId, change: Partial<Customer>) => {
      const saved = { ...customers.get(id)!, ...change } as Customer;
      customers.set(id, saved);
      calls.push("customer_update");
      return ok(saved);
    },
  };
  const deps: CheckoutCustomerDependencies = {
    findOrderContact: async () => ok(contactId),
    lockContact: async () => { calls.push("contact_lock"); return ok(null); },
    settleCheckoutCustomer: async (input) => settleCheckoutCustomer(input, repository as never) as never,
    setOrderCustomer: async (_access, customerId) => { calls.push("order_customer"); orderCustomers.push(customerId); return ok(null); },
    moveContactToCustomer: async (input) => { moves.push(input); return ok({ moved: true }); },
    saveOrderBilling: async (_access, billing) => { billings.push(billing); return ok(null); },
    rememberOrderDetails: async (details) => { remembered.push(details); return ok(null); },
    setFavoritePaymentMethod: async ({ customerId, paymentMethodId }) => {
      calls.push("favorite");
      customers.set(customerId, { ...customers.get(customerId)!, favoritePaymentMethodId: paymentMethodId });
      return ok({ applied: true });
    },
  };
  return { deps, customers, calls, moves, orderCustomers, billings, remembered };
}
const carla = (fields: Partial<Customer> = {}): Customer => ({ id: uuid(50) as CustomerId, name: "Carla Ríos" as Customer["name"], phone: "+51977909427" as Customer["phone"],
  document: null, lastDelivery: null, lastBilling: null, favoritePaymentMethodId: null, ...fields });
const dni = (number: string): CustomerDocument => ({ type: "national_id", number: number as DocumentNumber });
const kira: OrderBilling = { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Arequipa 123, Lince" };
const kiraInvoice = { taxId: "20601234567" as DocumentNumber, name: "Comercial Kira S.A.C.", address: "Av. Arequipa 123, Lince" };

function fixture(initial: CheckoutOrder | null = base, customers = customersFixture()) {
  let order = initial ? { ...initial } : null;
  const writes: string[] = [];
  const deps: CheckoutDependencies = {
    transaction: async (_companyId, work) => work(),
    findOrder: async () => ok(order),
    findOrderForUpdate: async () => ok(order),
    saveBuyer: async (_access, data) => { writes.push("buyer"); order = { ...order!, buyer: data }; return ok(null); },
    saveConfirmed: async (_access, at) => { writes.push("confirmed"); order = { ...order!, checkoutConfirmedAt: at }; return ok(null); },
    ...customers.deps,
  };
  const findItemPhotos = vi.fn<GetOrderCheckoutDependencies["findItemPhotos"]>(async () => ok(new Map()));
  return { deps: { ...deps, findItemPhotos } satisfies CheckoutDependencies & GetOrderCheckoutDependencies, writes, stored: () => order, findItemPhotos, customers };
}

test("enabling is an idempotent read that never writes or moves the enable timestamp", async () => {
  const f = fixture();
  for (let attempt = 0; attempt < 2; attempt += 1)
    expect(await enableOrderCheckout(access.orderId, seller, f.deps)).toMatchObject({ data: { number: 1001 } });
  expect(f.stored()?.checkoutEnabledAt).toEqual(base.checkoutEnabledAt);
  expect(f.writes).toEqual([]);
});

test("the seller's link read takes no row lock and opens no transaction", async () => {
  const f = fixture();
  const forUpdate = vi.fn(f.deps.findOrderForUpdate);
  const transaction = vi.fn(f.deps.transaction);
  const deps = { ...f.deps, findOrderForUpdate: forUpdate, transaction };
  expect(await enableOrderCheckout(access.orderId, seller, deps)).toMatchObject({ data: { number: 1001 } });
  expect(forUpdate).not.toHaveBeenCalled();
  expect(transaction).not.toHaveBeenCalled();
});

test("the seller's link read of another company's order is unavailable", async () => {
  const f = fixture({ ...base, companyId: uuid(9) as CompanyId });
  expect(await enableOrderCheckout(access.orderId, seller, { findOrder: f.deps.findOrder })).toMatchObject({ error: { code: "CHECKOUT_UNAVAILABLE" } });
});

test("public view exposes only checkout data and uses the order total, not a recomputed subtotal", async () => {
  const f = fixture({ ...base, buyer: { name: null, phone: buyer.phone, contactId: uuid(5) as ContactId } });
  const result = await getOrderCheckout(access, f.deps);
  expect(result).toEqual({ success: true, data: { photos: new Map(), checkout: { companyName: "Store", number: 1001, buyer: { name: null, phone: buyer.phone },
    items: [{ variantId: uuid(4), productName: "Product", variantAttributes: {}, sku: null, quantity: 2, unitPrice: { amount: 50, currency: "PEN" }, subtotal: base.itemsTotal }],
    itemsTotal: base.itemsTotal, delivery: null, deliveryCost: base.deliveryCost, total, state: { kind: "pending" } } } });
  expect(f.writes).toEqual([]);
});

test("returns the checkout with the current photo of each item's product", async () => {
  const polo = uuid(4) as VariantId;
  const taza = uuid(6) as VariantId;
  const f = fixture({ ...base, items: [base.items[0], { ...base.items[0], id: uuid(7) as OrderItemId, variantId: taza, productName: "Taza blanca" }] });
  f.findItemPhotos.mockResolvedValue(ok(new Map([[polo, "https://cdn.example/polo-new.webp"]])));
  const result = await getOrderCheckout(access, f.deps);
  expect(result).toMatchObject({ success: true, data: { photos: new Map([[polo, "https://cdn.example/polo-new.webp"]]), checkout: { items: [{ productName: "Product" }, { productName: "Taza blanca" }] } } });
});

test("returns the checkout without photos when the photos cannot be read", async () => {
  const f = fixture();
  f.findItemPhotos.mockResolvedValue(err({ code: "PHOTOS_UNAVAILABLE" as const, message: "down" }));
  expect(await getOrderCheckout(access, f.deps)).toMatchObject({ success: true, data: { photos: new Map(), checkout: { number: 1001 } } });
});

test("asks for the photos of each variant once", async () => {
  const f = fixture({ ...base, items: [base.items[0], { ...base.items[0], id: uuid(7) as OrderItemId }] });
  await getOrderCheckout(access, f.deps);
  expect(f.findItemPhotos).toHaveBeenCalledOnce();
  expect(f.findItemPhotos).toHaveBeenCalledWith([uuid(4)]);
});

test("does not look for photos when the checkout is unavailable", async () => {
  const f = fixture(null);
  expect(await getOrderCheckout(access, f.deps)).toMatchObject({ error: { code: "CHECKOUT_UNAVAILABLE" } });
  expect(f.findItemPhotos).not.toHaveBeenCalled();
});

test("confirms with new or prefilled buyer and preserves the server-owned contact reference", async () => {
  for (const prefill of [null, { contactId: null, name: null, phone: "+14155552671" }, { contactId: uuid(5) as ContactId, name: "Old", phone: "+14155552671" }]) {
    const f = fixture({ ...base, buyer: prefill });
    expect(await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, f.deps)).toMatchObject({ data: { changed: true, checkout: { state: { kind: "confirmed", confirmedAt: now }, buyer } } });
    expect(f.stored()).toEqual({ ...base, checkoutConfirmedAt: now, buyer: { ...buyer, contactId: prefill?.contactId ?? null } });
  }
});

test("repeated confirmations return the existing summary even with stale total and different buyer", async () => {
  const f = fixture();
  await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, f.deps);
  const first = f.stored();
  expect(await confirmOrderCheckout({ buyer: { ...buyer, name: "Other" as BuyerData["name"] }, expectedTotal: { ...total, amount: 1 } }, access, new Date("2027-01-01"), f.deps))
    .toMatchObject({ data: { changed: false, checkout: { buyer, state: { kind: "confirmed", confirmedAt: now } } } });
  expect(f.stored()).toEqual(first);
  expect(f.writes).toEqual(["buyer", "confirmed"]);
  expect(await enableOrderCheckout(access.orderId, seller, f.deps)).toMatchObject({ data: { number: 1001 } });
});

test("unavailable links do not disclose or mutate absent, disabled or mismatched orders", async () => {
  for (const order of [null, { ...base, companyId: uuid(9) as CompanyId }, { ...base, id: uuid(9) as OrderId }, { ...base, checkoutEnabledAt: null }]) {
    const f = fixture(order);
    expect(await getOrderCheckout(access, f.deps)).toMatchObject({ error: { code: "CHECKOUT_UNAVAILABLE" } });
    expect(await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, f.deps)).toMatchObject({ error: { code: "CHECKOUT_UNAVAILABLE" } });
    expect(f.writes).toEqual([]);
    expect(await enableOrderCheckout(access.orderId, seller, f.deps)).toMatchObject({ success: false });
  }
});

test("cancellation blocks enable and confirm and takes precedence over existing confirmation", async () => {
  for (const checkoutConfirmedAt of [null, now]) {
    const f = fixture({ ...base, cancelled: true, checkoutConfirmedAt, buyer: { ...buyer, contactId: null } });
    expect(await getOrderCheckout(access, f.deps)).toMatchObject({ data: { checkout: { state: { kind: "cancelled" } } } });
    expect(await enableOrderCheckout(access.orderId, seller, f.deps)).toMatchObject({ error: { code: "ORDER_CANCELLED" } });
    expect(await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, f.deps)).toMatchObject({ error: { code: "ORDER_CANCELLED" } });
    expect(f.writes).toEqual([]);
  }
});

test("invalid buyer or total rejects the first confirmation without writes", async () => {
  for (const input of [
    { buyer: { ...buyer, name: " " as BuyerData["name"] }, expectedTotal: total },
    { buyer, expectedTotal: { ...total, amount: 100 } },
    { buyer, expectedTotal: { ...total, currency: "USD" as const } },
  ]) {
    const f = fixture();
    expect((await confirmOrderCheckout(input, access, now, f.deps)).success).toBe(false);
    expect(f.writes).toEqual([]);
  }
});

test("technical failures propagate without a false success or subsequent writes", async () => {
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unavailable" });
  const f = fixture();
  expect(await getOrderCheckout(access, { findOrder: async () => failure, findItemPhotos: f.findItemPhotos })).toEqual(failure);
  expect(await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, { ...f.deps, saveBuyer: async () => failure })).toEqual(failure);
  expect(f.writes).toEqual([]);
  expect(await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, { ...f.deps, transaction: async () => failure })).toEqual(failure);
});


function deliveryFixture(customers = customersFixture()) {
  const order = { ...base, branchId: testBranchId, items: [base.items[0]] as const, sellerId: seller.userId, fromCatalog: false, buyerContact: null, createdAt: now, scheduledDispatchDate: null, deliveryTransitDays: null, shippedAt: null,
    completedAt: null, deliveredAt: null, deliveryStatus: "pending" as const, stockDeducted: false, stockDeductedAt: null, stockWarehouseId: null, cancelledAt: null, payments: [],
    delivery: null, deliveryCost: { amount: 0, currency: "PEN" as const }, deliveryCharge: { amount: 0, currency: "PEN" as const }, extraFeeCharge: { amount: 0, currency: "PEN" as const }, total: base.itemsTotal, billing: null };
  const deps: ConfirmCheckoutDeliveryDependencies = {
    transaction: async (_company, work) => work(), findOrderForUpdate: async () => ok(order),
    getStoreSettings: vi.fn(async () => ok({ version: 2, home: { enabled: false }, agency: { enabled: false }, couriers: [],
      store: { enabled: true, pickupPoint: { name: "Shop", address: "Street", instructions: null } } })),
    resolveSelectedDeliveryRate: vi.fn(async () => err({ code: "RATE_UNAVAILABLE" as const, message: "Unavailable" })),
    saveDelivery: vi.fn(async () => ok(null)), publishStockEvent: vi.fn(async () => ok({ kind: "not_due" as const })),
    findVariantStock: vi.fn(async () => ok(new Map())), saveBuyer: vi.fn(async () => ok(null)), saveConfirmed: vi.fn(async () => ok(null)),
    activeFreeDeliveries: async () => ok([]), ...customers.deps,
  };
  const input = { buyer, expectedTotal: order.total, delivery: { kind: "replace" as const,
    selection: { method: "store" as const, recipient: { name: "Ana", phone: "999", identity: { kind: "absent" as const } } },
    expectedPrice: { amount: 0, currency: "PEN" as const }, dispatchDay: null } };
  return { order, deps, input, customers };
}

test("checkout pickup uses buyer authority and validates price separately from total before any write", async () => {
  const f = deliveryFixture();
  expect(await confirmCheckoutDelivery({ ...f.input, delivery: { ...f.input.delivery, expectedPrice: { amount: 2, currency: "PEN" } } }, access, now, f.deps))
    .toMatchObject({ error: { code: "TOTAL_CHANGED", currentPrice: { amount: 0 } } });
  expect(f.deps.saveDelivery).not.toHaveBeenCalled();
  expect(await confirmCheckoutDelivery({ ...f.input, expectedTotal: { amount: 99, currency: "PEN" } }, access, now, f.deps))
    .toMatchObject({ error: { code: "TOTAL_CHANGED" } });
  expect(f.deps.saveBuyer).not.toHaveBeenCalled();
  expect(f.deps.saveConfirmed).not.toHaveBeenCalled();
  expect(f.deps.publishStockEvent).not.toHaveBeenCalled();
  expect(await confirmCheckoutDelivery(f.input, access, now, f.deps)).toMatchObject({ data: { changed: true, checkout: { total: { amount: 100 } } } });
  expect(f.deps.saveDelivery).toHaveBeenCalledWith(access.orderId, access.companyId,
    expect.objectContaining({ delivery: expect.objectContaining({ recordedBy: { kind: "buyer" }, settingsVersion: 2 }), deliveryCharge: { amount: 0, currency: "PEN" } }));
  expect(f.deps.resolveSelectedDeliveryRate).not.toHaveBeenCalled();
});

test("checkout keep requires an existing delivery and preserves historical prices and author without reading settings", async () => {
  const f = deliveryFixture();
  const input = { ...f.input, delivery: { kind: "keep" as const } };
  expect(await confirmCheckoutDelivery(input, access, now, f.deps)).toMatchObject({ error: { code: "INVALID_CHECKOUT" } });
  const historical = { ...f.order, deliveryCost: { amount: 30, currency: "PEN" as const },
    deliveryCharge: { amount: 0, currency: "PEN" as const }, extraFeeCharge: { amount: 0, currency: "PEN" as const }, delivery: { method: "home" as const,
      recipient: f.input.delivery.selection.recipient, destination: { address: "Old street", country: "PE" as const, districtCode: "150101", district: "Old district", province: "Lima", department: "Lima", instructions: null },
      pricing: { quotationId: "00000000-0000-4000-8000-000000000020", rateId: "00000000-0000-4000-8000-000000000021", optionId: "00000000-0000-4000-8000-000000000022", settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
      recordedBy: { kind: "seller" as const, userId: seller.userId } } };
  f.deps = { ...f.deps, findOrderForUpdate: async () => ok(historical as unknown as typeof f.order) };
  expect(await confirmCheckoutDelivery({ ...input, expectedTotal: historical.total }, access, now, f.deps))
    .toMatchObject({ data: { changed: true, checkout: { total: historical.total } } });
  expect(f.deps.saveDelivery).not.toHaveBeenCalled();
  expect(f.deps.getStoreSettings).not.toHaveBeenCalled();
  expect(f.deps.resolveSelectedDeliveryRate).not.toHaveBeenCalled();
});

test("checkout keep sets only the recipient name and phone of the kept delivery when told who receives", async () => {
  const f = deliveryFixture();
  const kept = { ...f.order, deliveryCost: { amount: 30, currency: "PEN" as const }, deliveryCharge: { amount: 0, currency: "PEN" as const }, extraFeeCharge: { amount: 0, currency: "PEN" as const }, delivery: { method: "home" as const, recipient: { name: "Seller typed", phone: "999", identity: { kind: "absent" as const } },
    destination: { address: "Home street", country: "PE" as const, districtCode: "150101", district: "Old district", province: "Lima", department: "Lima", instructions: null },
    pricing: { quotationId: "00000000-0000-4000-8000-000000000020", rateId: "00000000-0000-4000-8000-000000000021", optionId: "00000000-0000-4000-8000-000000000022", settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
    recordedBy: { kind: "seller" as const, userId: seller.userId } } } as unknown as typeof f.order;
  f.deps = { ...f.deps, findOrderForUpdate: async () => ok(kept) };
  const input = { ...f.input, expectedTotal: kept.total, delivery: { kind: "keep" as const, recipient: { name: "Ana", phone: "+51977909427" } } };
  expect(await confirmCheckoutDelivery(input, access, now, f.deps)).toMatchObject({ data: { changed: true } });
  expect(f.deps.saveDelivery).toHaveBeenCalledWith(access.orderId, access.companyId, expect.objectContaining({ delivery: expect.objectContaining({
    method: "home", recipient: { name: "Ana", phone: "+51977909427", identity: { kind: "absent" } },
    destination: expect.objectContaining({ address: "Home street" }) }) }));
  vi.mocked(f.deps.saveDelivery).mockClear();
  const same = { ...input, delivery: { kind: "keep" as const, recipient: { name: "Seller typed", phone: "999" } } };
  await confirmCheckoutDelivery(same, access, now, f.deps);
  expect(f.deps.saveDelivery).not.toHaveBeenCalled();
});

test("checkout keep leaves the recipient of a delivery that already progressed untouched and still confirms", async () => {
  const f = deliveryFixture();
  const kept = { ...f.order, deliveryCost: { amount: 30, currency: "PEN" as const }, deliveryCharge: { amount: 0, currency: "PEN" as const }, extraFeeCharge: { amount: 0, currency: "PEN" as const }, deliveryStatus: "shipped" as const, shippedAt: now,
    delivery: { method: "home" as const, recipient: { name: "Seller typed", phone: "999", identity: { kind: "absent" as const } },
    destination: { address: "Home street", country: "PE" as const, districtCode: "150101", district: "Old district", province: "Lima", department: "Lima", instructions: null },
    pricing: { quotationId: "00000000-0000-4000-8000-000000000020", rateId: "00000000-0000-4000-8000-000000000021", optionId: "00000000-0000-4000-8000-000000000022", settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
    recordedBy: { kind: "seller" as const, userId: seller.userId } } } as unknown as typeof f.order;
  f.deps = { ...f.deps, findOrderForUpdate: async () => ok(kept) };
  const input = { ...f.input, expectedTotal: kept.total, delivery: { kind: "keep" as const, recipient: { name: "Ana", phone: "+51977909427" } } };
  expect(await confirmCheckoutDelivery(input, access, now, f.deps)).toMatchObject({ data: { changed: true } });
  expect(f.deps.saveDelivery).not.toHaveBeenCalled();
  expect(f.deps.saveBuyer).toHaveBeenCalled();
  expect(f.deps.saveConfirmed).toHaveBeenCalled();
});

test("checkout confirmation replay preserves buyer and delivery without resolving or writing again", async () => {
  const f = deliveryFixture();
  const confirmed = { ...f.order, buyer: { ...buyer, contactId: null }, checkoutConfirmedAt: now };
  f.deps = { ...f.deps, findOrderForUpdate: async () => ok(confirmed) };
  expect(await confirmCheckoutDelivery({ ...f.input, expectedTotal: { amount: 1, currency: "PEN" } }, access, now, f.deps))
    .toMatchObject({ data: { changed: false, checkout: { buyer, total: confirmed.total } } });
  expect(f.deps.getStoreSettings).not.toHaveBeenCalled();
  expect(f.deps.saveDelivery).not.toHaveBeenCalled();
  expect(f.deps.saveBuyer).not.toHaveBeenCalled();
  expect(f.deps.saveConfirmed).not.toHaveBeenCalled();
});


test("checkout exposes the saved delivery and customer charge without seller identity or repricing", async () => {
  const parsed = parseDeliverySnapshot({ method: "home", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } },
    destination: { address: "Historical street", country: "PE", districtCode: "150101", district: "Historical district", province: "Lima", department: "Lima", instructions: null },
    pricing: { quotationId: "00000000-0000-4000-8000-000000000020", rateId: "00000000-0000-4000-8000-000000000021", optionId: "00000000-0000-4000-8000-000000000022", settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null }, recordedBy: { kind: "seller", userId: seller.userId } });
  if (!parsed.success) throw new Error("Invalid delivery fixture");
  const f = fixture({ ...base, delivery: parsed.data });
  const result = await getOrderCheckout(access, f.deps);
  expect(result).toMatchObject({ success: true, data: { checkout: { deliveryCost: base.deliveryCost, total: base.total,
    delivery: { method: "home", destination: { address: "Historical street", district: "Historical district" } } } } });
  if (!result.success) throw new Error("Expected checkout");
  expect(result.data.checkout.delivery).not.toHaveProperty("recordedBy");
  expect(result.data.checkout).not.toHaveProperty("deliveryCharge");
  expect(f.writes).toEqual([]);
});

test("the buyer confirms a cheaper delivery with short stock", async () => {
  const f = deliveryFixture();
  const paid = { id: "00000000-0000-4000-8000-0000000000a1", orderId: access.orderId, status: "confirmed" as const, amount: { amount: 100, currency: "PEN" as const },
    method: "digital_wallet" as const, deductStockIfPartial: false, data: { confirmedAt: now, confirmedBy: { kind: "legacy" as const }, evidence: { kind: "manual" as const } } };
  const priced = { ...f.order, payments: [paid], deliveryCost: { amount: 30, currency: "PEN" as const }, deliveryCharge: { amount: 30, currency: "PEN" as const },
    total: { amount: 130, currency: "PEN" as const },
    delivery: { method: "home" as const, recipient: f.input.delivery.selection.recipient, destination: { address: "Old street", country: "PE" as const, districtCode: "150101", district: "Old district", province: "Lima", department: "Lima", instructions: null },
      pricing: { quotationId: "00000000-0000-4000-8000-000000000020", rateId: "00000000-0000-4000-8000-000000000021", optionId: "00000000-0000-4000-8000-000000000022", settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
      recordedBy: { kind: "seller" as const, userId: seller.userId } } } as unknown as typeof f.order;
  f.deps = { ...f.deps, findOrderForUpdate: async () => ok(priced),
    publishStockEvent: vi.fn(async () => ok<DeductionOutcome>({ kind: "short", shortItems: [{ variantId: priced.items[0].variantId, available: 0 as never }] })) };
  expect(await confirmCheckoutDelivery(f.input, access, now, f.deps)).toMatchObject({ success: true, data: { changed: true } });
  expect(f.deps.saveDelivery).toHaveBeenCalledTimes(1);
  expect(f.deps.publishStockEvent).toHaveBeenCalledWith({ companyId: access.companyId, orderId: access.orderId });
  expect(f.deps.saveConfirmed).toHaveBeenCalled();
});

test("the buyer can replace the delivery of an order with a live sale document: the sale document does not freeze the order", async () => {
  const f = deliveryFixture();
  f.deps = { ...f.deps, findOrderForUpdate: async () => ok({ ...f.order, taxSubmissionLock: { saleDocumentId: uuid(80), status: "issued" } } as typeof f.order) };
  expect(await confirmCheckoutDelivery(f.input, access, now, f.deps)).toMatchObject({ success: true });
  expect(f.deps.saveDelivery).toHaveBeenCalledTimes(1);
  expect(f.deps.saveConfirmed).toHaveBeenCalled();
});

test("the public checkout shows nothing of a live sale document", async () => {
  const result = await getOrderCheckout(access, fixture({ ...base, taxSubmissionLock: { saleDocumentId: uuid(80), status: "in_doubt" } }).deps);
  expect(result).toMatchObject({ success: true });
  expect(JSON.stringify(result)).not.toMatch(/receipt|deliveryLocked/i);
});

const homeDelivery = (extra: Partial<{ address: string; districtCode: string }> = {}) => ({ method: "home" as const, recipient: { name: "Seller typed", phone: "999", identity: { kind: "absent" as const } },
  destination: { address: "Av. Arequipa 123", country: "PE" as const, districtCode: "150101", district: "Lince", province: "Lima", department: "Lima", instructions: null, ...extra },
  pricing: { quotationId: uuid(20), rateId: uuid(21), optionId: uuid(22), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null }, recordedBy: { kind: "seller" as const, userId: seller.userId } });

test("confirming an order without customer resolves it and ties the order", async () => {
  const f = fixture(base, customersFixture());
  const result = await confirmOrderCheckout({ buyer: { ...buyer, document: dni("45678912") }, expectedTotal: total }, access, now, f.deps);
  expect(result).toMatchObject({ success: true, data: { changed: true, customer: { outcome: "created", written: ["name", "phone", "document"] } } });
  const [created] = [...f.customers.customers.values()];
  expect(created).toMatchObject({ name: "Ana", phone: buyer.phone, document: dni("45678912") });
  expect(f.customers.orderCustomers).toEqual([created.id]);
  expect(f.customers.calls).toEqual(["identity_lock", "customer_insert", "order_customer"]);
});

test("confirming an order that already has a customer never moves it and updates its name", async () => {
  const mine = carla({ id: uuid(60) as CustomerId, phone: "+51900000001" as Customer["phone"] });
  const other = carla();
  const f = fixture({ ...base, customerId: mine.id }, customersFixture([mine, other]));
  const result = await confirmOrderCheckout({ buyer: { name: "Carla R. Ríos" as BuyerData["name"], phone: other.phone as unknown as BuyerData["phone"] }, expectedTotal: total }, access, now, f.deps);
  expect(result).toMatchObject({ success: true, data: { customer: { customerId: mine.id, outcome: "kept", written: ["name"], phoneTaken: true } } });
  expect(f.customers.orderCustomers).toEqual([]);
  expect(f.customers.customers.get(mine.id)).toMatchObject({ name: "Carla R. Ríos", phone: "+51900000001" });
  expect(f.customers.customers.get(other.id)).toMatchObject({ name: "Carla Ríos" });
});

test("a repeated confirmation writes no customer", async () => {
  const f = fixture();
  await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, f.deps);
  const before = [...f.customers.calls];
  expect(await confirmOrderCheckout({ buyer: { ...buyer, name: "Other" as BuyerData["name"] }, expectedTotal: total }, access, now, f.deps))
    .toMatchObject({ data: { changed: false, customer: null } });
  expect(f.customers.calls).toEqual(before);
  expect(f.customers.remembered).toHaveLength(1);
});

test("a confirmation with a favorite method makes it the «Pago favorito» of a customer without one", async () => {
  const f = fixture();
  const yape = uuid(70) as FavoritePaymentMethodId;
  expect((await confirmOrderCheckout({ buyer, expectedTotal: total, favoritePaymentMethodId: yape }, access, now, f.deps)).success).toBe(true);
  expect([...f.customers.customers.values()].map((customer) => customer.favoritePaymentMethodId)).toEqual([yape]);
});

test("a confirmation keeps the «Pago favorito» a customer already has", async () => {
  const bcp = uuid(71) as FavoritePaymentMethodId;
  const customers = customersFixture([carla({ favoritePaymentMethodId: bcp })]);
  const f = fixture(base, customers);
  const carlaBuyer = { name: "Carla Ríos" as BuyerData["name"], phone: carla().phone as unknown as BuyerData["phone"] };
  expect((await confirmOrderCheckout({ buyer: carlaBuyer, expectedTotal: total, favoritePaymentMethodId: uuid(70) as FavoritePaymentMethodId }, access, now, f.deps)).success).toBe(true);
  expect(customers.orderCustomers).toEqual([carla().id]);
  expect(customers.customers.get(carla().id)?.favoritePaymentMethodId).toBe(bcp);
  expect(customers.calls).not.toContain("favorite");
});

test("a confirmation without a favorite method sets none", async () => {
  const f = fixture();
  await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, f.deps);
  expect(f.customers.calls).not.toContain("favorite");
});

test("a confirmation failing with TOTAL_CHANGED takes no identity lock and writes no customer", async () => {
  const f = fixture();
  expect(await confirmOrderCheckout({ buyer: { ...buyer, document: dni("45678912") }, expectedTotal: { ...total, amount: 1 } }, access, now, f.deps)).toMatchObject({ error: { code: "TOTAL_CHANGED" } });
  expect(f.customers.calls).not.toContain("identity_lock");
  expect(f.customers.customers.size).toBe(0);
  expect(f.customers.orderCustomers).toEqual([]);
  expect(f.writes).toEqual([]);
});

test("the contact lock comes before the order lock and the identity lock", async () => {
  const contactId = uuid(5) as ContactId;
  const customers = customersFixture([], contactId);
  const f = fixture({ ...base, buyer: { contactId, name: null, phone: null } }, customers);
  const findForUpdate = f.deps.findOrderForUpdate;
  f.deps = { ...f.deps, findOrderForUpdate: async (scope) => { customers.calls.push("order_lock"); return findForUpdate(scope); } };
  await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, f.deps);
  expect(customers.calls.slice(0, 3)).toEqual(["contact_lock", "order_lock", "identity_lock"]);
  const without = customersFixture();
  await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, fixture(base, without).deps);
  expect(without.calls).not.toContain("contact_lock");
});

test("a chat order on an empty contact customer moves the contact to the resolved customer", async () => {
  const contactId = uuid(5) as ContactId;
  const empty: Customer = { id: uuid(70) as CustomerId, name: null, phone: null, document: null, lastDelivery: null, lastBilling: null, favoritePaymentMethodId: null };
  const existing = carla();
  const customers = customersFixture([empty, existing], contactId);
  const f = fixture({ ...base, customerId: empty.id, buyer: { contactId, name: null, phone: null } }, customers);
  await confirmOrderCheckout({ buyer: { name: "Carla Ríos" as BuyerData["name"], phone: existing.phone as unknown as BuyerData["phone"] }, expectedTotal: total }, access, now, f.deps);
  expect(customers.orderCustomers).toEqual([existing.id]);
  expect(customers.moves).toEqual([{ contactId, from: empty.id, to: existing.id }]);
});

test("a chat order whose seller set a home delivery records it on the customer resolved at checkout with keep", async () => {
  const customers = customersFixture();
  const f = deliveryFixture(customers);
  const withHome = { ...f.order, total: f.order.total, delivery: homeDelivery() } as unknown as typeof f.order;
  f.deps = { ...f.deps, findOrderForUpdate: async () => ok(withHome) };
  const input = { ...f.input, expectedTotal: withHome.total, delivery: { kind: "keep" as const } };
  expect(await confirmCheckoutDelivery(input, access, now, f.deps)).toMatchObject({ data: { changed: true } });
  const [created] = [...customers.customers.values()];
  expect(customers.remembered).toEqual([{ customerId: created.id, homeDelivery: { districtCode: "150101", address: "Av. Arequipa 123" } }]);
});

test("unchanged seller tax billing confirmed at checkout becomes the customer's last billing", async () => {
  const f = fixture({ ...base, billing: kira });
  await confirmOrderCheckout({ buyer, invoice: kiraInvoice, expectedTotal: total }, access, now, f.deps);
  const [created] = [...f.customers.customers.values()];
  expect(f.customers.billings).toEqual([]);
  expect(f.customers.remembered).toEqual([{ customerId: created.id, billing: kira }]);
});

test("a checkout that never asked for an invoice keeps the seller's tax billing when the buyer confirms", async () => {
  const f = fixture({ ...base, billing: kira });
  await confirmOrderCheckout({ buyer: { ...buyer, document: dni("45678912") }, invoiceNotAsked: true, expectedTotal: total }, access, now, f.deps);
  const [created] = [...f.customers.customers.values()];
  expect(f.customers.billings).toEqual([]);
  expect(f.customers.remembered).toEqual([{ customerId: created.id, billing: kira }]);
});

test("a checkout invoice and document become the order's tax billing and the customer's document", async () => {
  const phoneOnly = carla();
  const f = fixture(base, customersFixture([phoneOnly]));
  await confirmOrderCheckout({ buyer: { name: "Carla Ríos" as BuyerData["name"], phone: phoneOnly.phone as unknown as BuyerData["phone"], document: dni("45678912") },
    invoice: { ...kiraInvoice, address: null }, expectedTotal: total }, access, now, f.deps);
  expect(f.customers.customers.size).toBe(1);
  expect(f.customers.customers.get(phoneOnly.id)).toMatchObject({ name: "Carla Ríos", document: dni("45678912") });
  expect(f.customers.billings).toEqual([{ ...kira, address: null }]);
});

test("lookup returns no match for a confirmed or cancelled checkout", async () => {
  const lookup = vi.fn(async () => ok({ name: "Carla Ríos", phone: "+51977909427" }));
  for (const state of ["confirmed", "cancelled", "not_enabled"] as const) {
    expect(await lookupCheckoutCustomer({ kind: "document", document: dni("45678912") }, access, { findCheckoutState: async () => ok({ state, number: number.data }), lookupCustomer: lookup }))
      .toMatchObject({ data: { match: null, matched: false, state } });
  }
  expect(await lookupCheckoutCustomer({ kind: "document", document: dni("45678912") }, access, { findCheckoutState: async () => ok(null), lookupCustomer: lookup }))
    .toMatchObject({ data: { match: null, state: "missing" } });
  expect(lookup).not.toHaveBeenCalled();
});

test("lookup by phone returns only the name", async () => {
  const deps = { findCheckoutState: async () => ok({ state: "pending" as const, number: number.data }), lookupCustomer: async () => ok({ name: "Carla Ríos", phone: "+51977909427" }) };
  expect(await lookupCheckoutCustomer({ kind: "phone", phone: "+51977909427" }, access, deps)).toMatchObject({ data: { match: { name: "Carla Ríos" }, matched: true } });
  const byPhone = await lookupCheckoutCustomer({ kind: "phone", phone: "+51977909427" }, access, deps);
  expect(byPhone.success && byPhone.data.match).toEqual({ name: "Carla Ríos" });
  const byDocument = await lookupCheckoutCustomer({ kind: "document", document: dni("45678912") }, access, deps);
  expect(byDocument.success && byDocument.data.match).toEqual({ name: "Carla Ríos", phone: "+51977909427" });
});

test("an invoice without razón social is refused with INVALID_BUYER and nothing is confirmed", async () => {
  const f = fixture();
  expect(await confirmOrderCheckout({ buyer, invoice: { ...kiraInvoice, name: "  " }, expectedTotal: total }, access, now, f.deps))
    .toMatchObject({ error: { code: "INVALID_BUYER", field: "invoice.name" } });
  expect(await confirmOrderCheckout({ buyer, invoice: { ...kiraInvoice, taxId: "123" as DocumentNumber }, expectedTotal: total }, access, now, f.deps))
    .toMatchObject({ error: { code: "INVALID_BUYER", field: "invoice.taxId" } });
  expect(await confirmOrderCheckout({ buyer: { ...buyer, document: { type: "national_id", number: "12" as DocumentNumber } }, expectedTotal: total }, access, now, f.deps))
    .toMatchObject({ error: { code: "INVALID_BUYER", field: "buyer.document.number" } });
  expect(f.writes).toEqual([]);
  expect(f.customers.calls).not.toContain("identity_lock");
});

test("a confirmation posted without document and invoice keys confirms as before", async () => {
  const f = fixture({ ...base, billing: null });
  expect(await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, f.deps)).toMatchObject({ success: true, data: { changed: true } });
  expect(f.customers.billings).toEqual([]);
  expect([...f.customers.customers.values()]).toMatchObject([{ name: "Ana", phone: buyer.phone, document: null }]);
});

test("a customer failure names its step and the order number, never the order id", async () => {
  const f = fixture();
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unavailable" });
  const result = await confirmOrderCheckout({ buyer, expectedTotal: total }, access, now, { ...f.deps, setOrderCustomer: async () => failure });
  expect(result).toMatchObject({ error: { code: "PERSISTENCE_UNAVAILABLE", customerWrite: { step: "set_order_customer", orderNumber: 1001 } } });
  expect(JSON.stringify(result)).not.toContain(access.orderId);
});

test("the seller's billing prefill reaches the checkout view only while pending", async () => {
  const personal: OrderBilling = { documentType: "national_id", number: "45678912", name: "Carla Ríos", address: null };
  const view = await getOrderCheckout(access, fixture({ ...base, billing: kira, buyer: { contactId: null, name: "Ana", phone: buyer.phone } }).deps);
  expect(view).toMatchObject({ data: { checkout: { invoice: kiraInvoice } } });
  const document = await getOrderCheckout(access, fixture({ ...base, billing: personal }).deps);
  expect(document).toMatchObject({ data: { checkout: { buyer: { name: null, phone: null, document: dni("45678912") } } } });
  const confirmed = await getOrderCheckout(access, fixture({ ...base, billing: kira, buyer: { contactId: null, name: "Ana", phone: buyer.phone }, checkoutConfirmedAt: now }).deps);
  expect(confirmed.success && confirmed.data.checkout).not.toHaveProperty("invoice");
});

test("choosing store pickup leaves the discounted products to charge and the order is paid and delivered", async () => {
  const f = deliveryFixture();
  const pen = (amount: number) => ({ amount, currency: "PEN" as const });
  const discounted = { ...f.order, items: [{ ...f.order.items[0], quantity: 1 as PositiveInteger, unitPrice: pen(50), subtotal: pen(50),
    discounts: { regularUnitPrice: pen(50), promotion: null, manual: null, orderShare: pen(49) } }] as const, itemsTotal: pen(50),
    discounts: { order: { value: { kind: "amount" as const, amount: pen(49) }, reason: "Por qué", givenBy: { userId: "seller", name: "Rosa" }, amount: pen(49) }, freeDelivery: null },
    deliveryCost: pen(10), deliveryCharge: pen(10), total: pen(11),
    delivery: { method: "home" as const, recipient: f.input.delivery.selection.recipient,
      destination: { address: "Street", country: "PE" as const, districtCode: "150101", district: "District", province: "Lima", department: "Lima", instructions: null },
      pricing: { quotationId: uuid(20), rateId: uuid(21), optionId: uuid(22), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
      recordedBy: { kind: "seller" as const, userId: seller.userId } } };
  const result = await confirmCheckoutDelivery({ ...f.input, expectedTotal: pen(1) }, access, now,
    { ...f.deps, findOrderForUpdate: async () => ok(discounted as unknown as typeof f.order) });
  expect(result).toMatchObject({ data: { checkout: { total: pen(1), discountAmount: pen(49) } } });
  expect(JSON.stringify(result)).not.toMatch(/Rosa|Por qué/);
  const [, , saved] = vi.mocked(f.deps.saveDelivery).mock.calls[0];
  const paid = { ...discounted, ...saved, payments: [{ id: uuid(40), orderId: access.orderId, amount: pen(1), status: "confirmed", method: "digital_wallet", deductStockIfPartial: false,
    data: { confirmedAt: now, confirmedBy: { kind: "seller", userId: seller.userId }, evidence: { kind: "manual" } } }], stockDeducted: true, stockDeductedAt: now } as unknown as OrderAggregate;
  expect(orderStateMachine.getPaymentSummary(paid)).toMatchObject({ data: { status: "paid", balanceDue: pen(0) } });
  expect(orderStateMachine.registerDelivery(paid, now)).toMatchObject({ success: true, data: { deliveryStatus: "delivered" } });
});

test("a free delivery that ended before confirming answers the new total and records nothing", async () => {
  const f = deliveryFixture();
  const offer = { id: uuid(50), name: "Free", minimum: { amount: 50, currency: "PEN" as const }, zones: { kind: "all" as const } };
  const deps = { ...f.deps, resolveSelectedDeliveryRate: async () => ok({ method: "home" as const, destination: peruPlaces.deliveryDistrict("150122" as DistrictCode)!, quotationId: uuid(20), rateId: uuid(21), optionId: uuid(22), settingsVersion: 1,
    price: { amount: 12, currency: "PEN" as const }, deliveryPayment: "prepaid" as const, extraFee: null, zoneId: uuid(23), dispatch: null } as never) };
  const input = { ...f.input, expectedTotal: { amount: 100, currency: "PEN" as const }, delivery: { kind: "replace" as const, dispatchDay: null, expectedPrice: { amount: 12, currency: "PEN" as const },
    selection: { method: "home" as const, rateId: uuid(21), recipient: f.input.delivery.selection.recipient, destination: { districtCode: "150122", address: "Street", instructions: null } } } } as unknown as Parameters<typeof confirmCheckoutDelivery>[0];
  expect(await confirmCheckoutDelivery(input, access, now, deps)).toMatchObject({ error: { code: "TOTAL_CHANGED" } });
  expect(f.deps.saveDelivery).not.toHaveBeenCalled();
  expect(f.deps.saveConfirmed).not.toHaveBeenCalled();
  expect(await confirmCheckoutDelivery(input, access, now, { ...deps, activeFreeDeliveries: async () => ok([offer]) }))
    .toMatchObject({ data: { checkout: { total: { amount: 100 }, deliveryCharge: { amount: 0 } } } });
});

const offeredDays = { days: ["2026-10-06", "2026-10-08"], transitDays: 2 as const };
function dispatchFixture(dispatch: typeof offeredDays | null, saved: Readonly<{ day: string | null; transit: 2 | null }> = { day: null, transit: null }) {
  const f = deliveryFixture();
  const order = { ...f.order, scheduledDispatchDate: saved.day as typeof f.order.scheduledDispatchDate, deliveryTransitDays: saved.transit };
  const deps = { ...f.deps, findOrderForUpdate: async () => ok(order), resolveSelectedDeliveryRate: async () => ok({ method: "home" as const, destination: peruPlaces.deliveryDistrict("150122" as DistrictCode)!, quotationId: uuid(20), rateId: uuid(21),
    optionId: uuid(22), settingsVersion: 1, price: { amount: 12, currency: "PEN" as const }, deliveryPayment: "prepaid" as const, extraFee: null, zoneId: uuid(23), dispatch } as never) };
  const confirm = (dispatchDay: string | null) => confirmCheckoutDelivery({ ...f.input, expectedTotal: { amount: 112, currency: "PEN" as const },
    delivery: { kind: "replace" as const, dispatchDay, expectedPrice: { amount: 12, currency: "PEN" as const }, selection: { method: "home" as const, rateId: uuid(21),
      recipient: f.input.delivery.selection.recipient, destination: { districtCode: "150122", address: "Street", instructions: null } } } } as never, access, now, deps);
  return { ...f, confirm };
}

test("the buyer's day is saved with the delivery and its transit time, and answered with the arrival date", async () => {
  const f = dispatchFixture(offeredDays);
  expect(await f.confirm("2026-10-08")).toMatchObject({ data: { checkout: { dispatch: { day: "2026-10-08", arrival: "2026-10-10" } } } });
  expect(f.deps.saveDelivery).toHaveBeenCalledWith(access.orderId, access.companyId, expect.objectContaining({ scheduledDispatchDate: "2026-10-08", deliveryTransitDays: 2 }));
});

test("a confirmation with a removed day saves nothing", async () => {
  for (const [dispatch, day, code] of [[null, "2026-10-08", "DISPATCH_DAY_REMOVED"], [offeredDays, "2026-10-07", "DISPATCH_DAY_UNAVAILABLE"], [offeredDays, null, "DISPATCH_DAY_REQUIRED"]] as const) {
    const f = dispatchFixture(dispatch);
    expect(await f.confirm(day)).toMatchObject({ error: { code, refusal: { orderNumber: 1001, optionId: uuid(22) } } });
    for (const write of [f.deps.saveDelivery, f.deps.saveBuyer, f.deps.saveConfirmed]) expect(write).not.toHaveBeenCalled();
    expect(f.customers.calls).toEqual([]);
  }
});

test("a buyer who replaces the delivery by one without days loses the old transit time, and a day with arrival with it", async () => {
  const arrival = dispatchFixture(null, { day: "2026-10-08", transit: 2 });
  await arrival.confirm(null);
  expect(arrival.deps.saveDelivery).toHaveBeenCalledWith(access.orderId, access.companyId, expect.objectContaining({ scheduledDispatchDate: null, deliveryTransitDays: null }));
  const noted = dispatchFixture(null, { day: "2026-10-08", transit: null });
  await noted.confirm(null);
  expect(noted.deps.saveDelivery).toHaveBeenCalledWith(access.orderId, access.companyId, expect.objectContaining({ scheduledDispatchDate: "2026-10-08", deliveryTransitDays: null }));
});

test("a day without transit time is never in the buyer's view of the order", async () => {
  const noted = { ...base, scheduledDispatchDate: "2026-10-08" as never, deliveryTransitDays: null };
  const page = await getOrderCheckout(access, { findOrder: async () => ok(noted), findItemPhotos: async () => ok(new Map()) });
  expect(page).toMatchObject({ success: true });
  expect(page.success && "dispatch" in page.data.checkout).toBe(false);
  const agreed = await getOrderCheckout(access, { findOrder: async () => ok({ ...noted, deliveryTransitDays: 2 as const }), findItemPhotos: async () => ok(new Map()) });
  expect(agreed).toMatchObject({ data: { checkout: { dispatch: { day: "2026-10-08", arrival: "2026-10-10" } } } });
});
