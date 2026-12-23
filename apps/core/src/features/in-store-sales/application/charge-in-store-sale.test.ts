import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { chargeInStoreSale, type ChargeInStoreSaleDependencies, type ChargeInStoreSaleInput, type InStoreSaleAccess } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, RegisterShiftId, UserId } from "@core/src/features/orders/domain/order";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { VariantId } from "@core/src/features/products/domain/product";

const access: InStoreSaleAccess = { companyId: "company" as CompanyId, userId: "ana" as UserId, country: "PE" };
const [polo, cap, socks] = ["polo", "cap", "socks"] as VariantId[];
const line = (variantId: VariantId, quantity: number) => ({ variantId, quantity: quantity as PositiveInteger });
const payment = (id: string, method: string, amount: number) => ({ paymentId: id as PaymentId, paymentMethodId: method as PaymentMethodId, amount: { amount, currency: "PEN" as const } });

const input = (overrides: Partial<ChargeInStoreSaleInput> = {}): ChargeInStoreSaleInput => ({
  orderId: "order" as OrderId, shiftId: "shift" as RegisterShiftId, sellerId: "luis" as UserId, items: [line(polo!, 1)],
  expectedTotal: { amount: 89, currency: "PEN" }, payments: [payment("p1", "cash", 89)], voucher: { kind: "none" }, ...overrides,
});

const dependencies = (overrides: Partial<ChargeInStoreSaleDependencies> = {}): ChargeInStoreSaleDependencies => ({
  transaction: (work) => work(),
  lockOpenShift: async () => ok({}),
  findActivePerson: async () => ok({}),
  listCurrentPaymentMethods: async () => ok(new Set(["cash", "card"])),
  checkVoucher: async () => ok(null),
  createOrder: vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "unused" })),
  findSellableVariantStock: async () => ok(new Map()),
  ...overrides,
});

test("payments that do not add up to the total are refused", async () => {
  const deps = dependencies();
  const result = await chargeInStoreSale(input({ payments: [payment("p1", "card", 50), payment("p2", "cash", 30)] }), access, deps);
  expect(result).toMatchObject({ success: false, error: { code: "PAYMENTS_DO_NOT_MATCH" } });
  expect(deps.createOrder).not.toHaveBeenCalled();
});

test("a deleted payment method is refused", async () => {
  const deps = dependencies();
  const result = await chargeInStoreSale(input({ payments: [payment("p1", "gone", 89)] }), access, deps);
  expect(result).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NOT_FOUND", paymentMethodId: "gone" } });
  expect(deps.createOrder).not.toHaveBeenCalled();
});

test("every short line is answered with what is available", async () => {
  const result = await chargeInStoreSale(input({ items: [line(polo!, 3), line(cap!, 2), line(socks!, 1)] }), access, dependencies({
    createOrder: async () => err({ code: "INSUFFICIENT_STOCK", message: "Not enough stock", variantId: polo! }),
    findSellableVariantStock: async () => ok(new Map([[polo!, 2], [cap!, 0], [socks!, 5]])),
  }));
  expect(result).toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK", lines: [{ variantId: polo, available: 2 }, { variantId: cap, available: 0 }] } });
});
