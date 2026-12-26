import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { createOrder, type CreateOrderDependencies, type CreateOrderInput, type OrderAccess } from "@core/src/features/orders/application/create-order";
import type { CompanyId, OrderId, OrderItemId, PositiveInteger, RegisterShiftId, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { BuyerName, PhoneNumber as BuyerPhone } from "@core/src/features/orders/domain/checkout";
import type { Customer, CustomerId, CustomerName, PhoneNumber } from "@core/src/features/customers/domain/customer";
import type { OrderBilling } from "@shared/orders-billing";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1) as CompanyId;
const context: OrderAccess = { companyId, userId: "seller" as UserId };
const input: CreateOrderInput = { place: { kind: "main" }, pricing: "automatic_discounts", id: id(2) as OrderId, 
  items: [{ variantId: id(3) as VariantId, quantity: 2 as PositiveInteger }] };

const carlaId = id(50) as CustomerId;
const rucBilling: OrderBilling = { documentType: "tax_id", number: "20601234567", name: "Carla Ríos SAC", address: "Av. Arequipa 123" };
const customerOf = (customerId: CustomerId, name: string, phone: string, lastBilling: OrderBilling | null = null): Customer =>
  ({ id: customerId, name: name as CustomerName, phone: phone as PhoneNumber, document: null, lastDelivery: null, lastBilling, favoritePaymentMethodId: null });
const typed = (name: string, phone: string) => ({ kind: "typed" as const, name: name as BuyerName, phone: phone as BuyerPhone, document: null });

function dependencies() {
  const saveOrder = vi.fn(async () => ok<null>(null));
  const findVariants = vi.fn(async (variantIds: readonly VariantId[]) => ok(variantIds.map((variantId) => ({ variantId, productName: "Current product",
    variantAttributes: { Size: "M" }, sku: null, productId: variantId, unitPrice: { amount: 0.29, currency: "PEN" as const }, volumePrices: [] }))));
  const scopedCompanies: CompanyId[] = [];
  const transaction: CreateOrderDependencies["transaction"] = async (id, work) => { scopedCompanies.push(id); return work(); };
  const findCustomerForOrder = vi.fn<CreateOrderDependencies["findCustomerForOrder"]>(async () => ok(null));
  const settleTypedCustomer = vi.fn<CreateOrderDependencies["settleTypedCustomer"]>(async (typed) => ok({ customer: customerOf(carlaId, "Carla Ríos", typed.phone), outcome: "created" as const }));
  const rememberOrderDetails = vi.fn<CreateOrderDependencies["rememberOrderDetails"]>(async () => ok(null));
  const reportCustomer = vi.fn<CreateOrderDependencies["reportCustomer"]>();
  const deps: CreateOrderDependencies = { allocateNumber: async () => ok(1001 as OrderNumber), transaction, orderExists: async () => ok(false), 
    findVariants, resolveSaleBranch: async () => ok(testBranchId), activePromotions: async () => ok(new Map()), sellerDiscountCap: async () => ok(null), reportDiscountRefused: () => {}, saveOrder, findCustomerForOrder, settleTypedCustomer, rememberOrderDetails, reportCustomer,
    newItemId: () => id(4) as OrderItemId, clock: () => new Date("2026-09-29T12:00:00Z") };
  return { deps, saveOrder, findVariants, scopedCompanies, findCustomerForOrder, settleTypedCustomer, rememberOrderDetails, reportCustomer };
}

test("creates a pending order from company scoped catalog and trusted seller without deducting stock", async () => {
  const { deps, saveOrder, findVariants, scopedCompanies } = dependencies();
  const result = await createOrder(input, context, deps);
  expect(result).toMatchObject({ success: true, data: { id: input.id, companyId, sellerId: context.userId,
    completedAt: null, payments: [], deliveryStatus: "pending", stockDeducted: false,
    total: { amount: 0.58, currency: "PEN" }, items: [{ id: id(4), subtotal: { amount: 0.58 } }] } });
  expect(scopedCompanies).toEqual([companyId]);
  expect(findVariants).toHaveBeenCalledWith([input.items[0].variantId], companyId);
  expect(saveOrder).toHaveBeenCalledWith(expect.objectContaining({ payments: [], stockDeducted: false }));
});

test("rejects invalid input and missing snapshots before writing", async () => {
  const first = dependencies();
  expect(await createOrder({ ...input, items: [] } as unknown as CreateOrderInput, context, first.deps))
    .toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  expect(first.scopedCompanies).toEqual([]);
  const second = dependencies();
  expect(await createOrder(input, context, { ...second.deps, findVariants: async () => ok([]) }))
    .toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", variantId: input.items[0].variantId } });
  expect(second.saveOrder).not.toHaveBeenCalled();
});

test("preserves duplicate and persistence failures from supplied capabilities", async () => {
  const first = dependencies();
  expect(await createOrder(input, context, { ...first.deps, orderExists: async () => ok(true) }))
    .toMatchObject({ success: false, error: { code: "ORDER_ALREADY_EXISTS" } });
  expect(first.findVariants).not.toHaveBeenCalled();
  const second = dependencies();
  expect(await createOrder(input, context, { ...second.deps, saveOrder: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unavailable" }) }))
    .toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

test("resolves every item of a twenty-item order with one lookup and keeps the snapshot fields only", async () => {
  const { deps, saveOrder, findVariants } = dependencies();
  const items = Array.from({ length: 20 }, (_, index) => ({ variantId: id(100 + index) as VariantId, quantity: 1 as PositiveInteger }));
  let next = 0;
  const withExtras = vi.fn(async (ids: readonly VariantId[]) => ok(ids.map((variantId) => ({ variantId, productName: "P", variantAttributes: {}, sku: null,
    unitPrice: { amount: 1, currency: "PEN" as const }, productId: "p", imageId: null, available: 5, volumePrices: [] }))));
  const result = await createOrder({ ...input, items: items as unknown as CreateOrderInput["items"] }, context, { ...deps, findVariants: withExtras, newItemId: () => id(200 + next++) as OrderItemId });
  expect(result.success).toBe(true);
  expect(withExtras).toHaveBeenCalledTimes(1);
  expect(findVariants).not.toHaveBeenCalled();
  const saved = (saveOrder.mock.calls as unknown as [Parameters<CreateOrderDependencies["saveOrder"]>[0]][])[0][0];
  expect(Object.keys(saved.items[0]).sort()).not.toContain("available");
});

const tier = (minQuantity: number, amount: number) => ({ minQuantity, unitPrice: { amount, currency: "PEN" as const } });
const tieredVariants = (volumePrices: readonly ReturnType<typeof tier>[]) => async (variantIds: readonly VariantId[]) => ok(variantIds.map((variantId) => ({ variantId, productName: "Polo",
  variantAttributes: { Size: "M" }, sku: null, productId: variantId, unitPrice: { amount: 10, currency: "PEN" as const }, volumePrices })));

test("a seller sale of 12 stores 8.00 and 96.00 for a variant with a 10-unit tier at 8.00", async () => {
  const { deps, saveOrder } = dependencies();
  const result = await createOrder({ ...input, items: [{ variantId: input.items[0].variantId, quantity: 12 as PositiveInteger }] }, context, { ...deps, findVariants: tieredVariants([tier(10, 8)]) });
  expect(result).toMatchObject({ success: true, data: { items: [{ quantity: 12, unitPrice: { amount: 8 }, subtotal: { amount: 96 } }], itemsTotal: { amount: 96 }, total: { amount: 96 } } });
  expect(saveOrder).toHaveBeenCalledWith(expect.objectContaining({ total: { amount: 96, currency: "PEN" } }));
});

test("a variant without tiers sells at its sale price as before", async () => {
  const { deps } = dependencies();
  const result = await createOrder({ ...input, items: [{ variantId: input.items[0].variantId, quantity: 12 as PositiveInteger }] }, context, { ...deps, findVariants: tieredVariants([]) });
  expect(result).toMatchObject({ success: true, data: { items: [{ unitPrice: { amount: 10 }, subtotal: { amount: 120 } }] } });
});

test("a picked customer ties the order, copies its last billing and writes nothing into its identity", async () => {
  const { deps, saveOrder, findCustomerForOrder, settleTypedCustomer, rememberOrderDetails } = dependencies();
  findCustomerForOrder.mockResolvedValue(ok(customerOf(carlaId, "Carla Ríos", "+51977909427", rucBilling)));
  const result = await createOrder({ ...input, customer: { kind: "picked", customerId: carlaId, name: "Carla R." as BuyerName, phone: "+51977909427" as BuyerPhone } }, context, deps);
  expect(result).toMatchObject({ success: true, data: { customerId: carlaId, billing: rucBilling, buyer: { contactId: null, name: "Carla R.", phone: "+51977909427" } } });
  expect(saveOrder).toHaveBeenCalledWith(expect.objectContaining({ customerId: carlaId, billing: rucBilling }));
  expect(findCustomerForOrder).toHaveBeenCalledWith({ customerId: carlaId });
  expect(settleTypedCustomer).not.toHaveBeenCalled();
  expect(rememberOrderDetails).toHaveBeenCalledWith({ customerId: carlaId, billing: rucBilling });
});

test("a picked customer of another company fails with CUSTOMER_NOT_FOUND", async () => {
  const { deps, saveOrder, rememberOrderDetails } = dependencies();
  const result = await createOrder({ ...input, customer: { kind: "picked", customerId: carlaId, name: "Carla" as BuyerName, phone: "+51977909427" as BuyerPhone } }, context, deps);
  expect(result).toMatchObject({ success: false, error: { code: "CUSTOMER_NOT_FOUND" } });
  expect(saveOrder).not.toHaveBeenCalled();
  expect(rememberOrderDetails).not.toHaveBeenCalled();
});

test("a typed customer from the installed app is resolved by phone", async () => {
  const { deps, saveOrder, settleTypedCustomer, reportCustomer } = dependencies();
  const result = await createOrder({ ...input, source: "installed_app", customer: typed("Carla", "+51977909427") }, context, deps);
  expect(settleTypedCustomer).toHaveBeenCalledWith({ current: null, document: null, phone: "+51977909427", name: "Carla" });
  expect(result).toMatchObject({ success: true, data: { customerId: carlaId, buyer: { name: "Carla", phone: "+51977909427" } } });
  expect(saveOrder).toHaveBeenCalledWith(expect.objectContaining({ customerId: carlaId }));
  expect(reportCustomer).toHaveBeenCalledWith({ kind: "resolved", orderNumber: 1001, customerId: carlaId, outcome: "created", source: "installed_app" });
});

test("a typed customer matched by phone keeps its name", async () => {
  const { deps, settleTypedCustomer } = dependencies();
  settleTypedCustomer.mockResolvedValue(ok({ customer: customerOf(carlaId, "Carla Ríos", "+51977909427"), outcome: "matched_phone" }));
  const result = await createOrder({ ...input, customer: typed("Rosa Díaz", "+51977909427") }, context, deps);
  expect(result).toMatchObject({ success: true, data: { customerId: carlaId, buyer: { name: "Rosa Díaz" } } });
  expect(settleTypedCustomer).toHaveBeenCalledTimes(1); // the capability matches and writes nothing; the order never updates the customer's name
  expect(deps.rememberOrderDetails).not.toHaveBeenCalled();
});

test("a new order with home delivery records it on its customer", async () => {
  const { deps, rememberOrderDetails } = dependencies();
  const homeDelivery = { districtCode: "150101", address: "Jr. Lima 456" };
  const result = await createOrder({ ...input, customer: typed("Carla Ríos", "+51977909427"), homeDelivery }, context, deps);
  expect(result.success).toBe(true);
  expect(rememberOrderDetails).toHaveBeenCalledWith({ customerId: carlaId, homeDelivery });
});

test("repeating an in-doubt creation returns the saved order and creates or writes no customer", async () => {
  const { deps, settleTypedCustomer, rememberOrderDetails, saveOrder, reportCustomer } = dependencies();
  // The order is already saved: the retry is refused as ORDER_ALREADY_EXISTS, which the client resolves by reading the order. No customer step runs.
  const result = await createOrder({ ...input, customer: typed("Carla", "+51977909427"), homeDelivery: { districtCode: "150101", address: "Jr. Lima 456" } }, context,
    { ...deps, orderExists: async () => ok(true) });
  expect(result).toMatchObject({ success: false, error: { code: "ORDER_ALREADY_EXISTS" } });
  expect(settleTypedCustomer).not.toHaveBeenCalled();
  expect(rememberOrderDetails).not.toHaveBeenCalled();
  expect(saveOrder).not.toHaveBeenCalled();
  expect(reportCustomer).not.toHaveBeenCalled();
});

test("a failed customer step reports the write and saves no order", async () => {
  const { deps, saveOrder, settleTypedCustomer, reportCustomer } = dependencies();
  settleTypedCustomer.mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unavailable" }));
  const result = await createOrder({ ...input, customer: typed("Carla", "+51977909427") }, context, deps);
  expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(saveOrder).not.toHaveBeenCalled();
  expect(reportCustomer).toHaveBeenCalledWith({ kind: "write_failed", orderNumber: 1001, operation: "settle_typed_customer", errorCode: "PERSISTENCE_UNAVAILABLE" });
});

const half = (authority: "capped" | "unlimited"): CreateOrderInput => ({ ...input, discounts: { lines: [], order: { value: { kind: "percent", percent: 50 }, reason: "Cliente frecuente" }, authorName: "Ana", authority } });

test("a sale with discounts stores them with who gave them", async () => {
  const { deps } = dependencies();
  const result = await createOrder(half("unlimited"), context, deps);
  expect(result).toMatchObject({ success: true, data: { number: 1001, discounts: { order: { reason: "Cliente frecuente", givenBy: { userId: "seller", name: "Ana" } } } } });
});

test("a sale above the seller's cap is refused before it takes a number", async () => {
  const { deps, saveOrder } = dependencies();
  const allocateNumber = vi.fn(deps.allocateNumber);
  expect(await createOrder(half("capped"), context, { ...deps, allocateNumber, sellerDiscountCap: async () => ok(10) }))
    .toMatchObject({ success: false, error: { code: "SELLER_DISCOUNT_LIMIT", cause: "given" } });
  expect(allocateNumber).not.toHaveBeenCalled();
  expect(saveOrder).not.toHaveBeenCalled();
});

test("the seller of an in-store order is the chosen person and the cashier is who charges", async () => {
  const { deps, saveOrder } = dependencies();
  const result = await createOrder({ ...input, inStore: { shiftId: id(60) as RegisterShiftId, sellerId: "luis" as UserId, expectedTotal: { amount: 0.58, currency: "PEN" } } },
    { companyId, userId: "ana" as UserId }, deps);
  const stored = { sellerId: "luis", inStore: { shiftId: id(60), cashierId: "ana" } };
  expect(result).toMatchObject({ success: true, data: stored });
  expect(saveOrder).toHaveBeenCalledWith(expect.objectContaining(stored));
});
