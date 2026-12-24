import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { chargeInStoreSale, type ChargeInStoreSaleDependencies, type ChargeInStoreSaleInput, type ChargeAccess } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, RegisterShiftId, UserId } from "@core/src/features/orders/domain/order";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { VariantId } from "@core/src/features/products/domain/product";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import type { Branch, BranchId } from "@core/src/features/branches/domain/branch";
import type { Workplaces } from "@core/src/features/branches/domain/workplaces";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

const access: ChargeAccess = { companyId: "company" as CompanyId, userId: "ana" as UserId, country: "PE", permissions: permissionsOf("seller"), features: ["branches_and_warehouses"] };
const branchNamed = (id: string, isMain = false) => ({ id: id as BranchId, name: id as Branch["name"], address: null, phone: null, isMain, warehouse: { id: `${id}-warehouse` as WarehouseId, name: id } });
const [main, miraflores] = [branchNamed("main", true), branchNamed("miraflores")];
const workplaces = (patch: Partial<Workplaces> = {}): Workplaces => ({ enabled: true, everyBranch: false, main, branches: [main, miraflores], sellsIn: [miraflores],
  warehouses: [main.warehouse, miraflores.warehouse], ...patch });
const [polo, cap, socks] = ["polo", "cap", "socks"] as VariantId[];
const line = (variantId: VariantId, quantity: number) => ({ variantId, quantity: quantity as PositiveInteger });
const payment = (id: string, method: string, amount: number) => ({ paymentId: id as PaymentId, paymentMethodId: method as PaymentMethodId, amount: { amount, currency: "PEN" as const } });

const input = (overrides: Partial<ChargeInStoreSaleInput> = {}): ChargeInStoreSaleInput => ({
  orderId: "order" as OrderId, shiftId: "shift" as RegisterShiftId, sellerId: "luis" as UserId, items: [line(polo!, 1)],
  expectedTotal: { amount: 89, currency: "PEN" }, payments: [payment("p1", "cash", 89)], voucher: { kind: "none" }, ...overrides,
});

const dependencies = (overrides: Partial<ChargeInStoreSaleDependencies> = {}): ChargeInStoreSaleDependencies => ({
  transaction: (work) => work(),
  lockOpenShift: async () => ok({ branchId: miraflores.id }),
  loadWorkplaces: async () => ok(workplaces()),
  findActivePerson: async () => ok({ id: "luis", name: "Luis", role: "seller" as const }),
  sellerSellsIn: async () => ok(true),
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

test("the short lines of a refused charge show the units of the shift's branch", async () => {
  const stock = vi.fn(async () => ok(new Map([[polo!, 1]])));
  const result = await chargeInStoreSale(input({ items: [line(polo!, 3)] }), access, dependencies({
    createOrder: async () => err({ code: "INSUFFICIENT_STOCK", message: "Not enough stock", variantId: polo! }), findSellableVariantStock: stock,
  }));
  expect(result).toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK", lines: [{ variantId: polo, available: 1 }] } });
  expect(stock).toHaveBeenCalledWith(miraflores.warehouse.id, [polo]);
});

test("the sale belongs to the branch of the register it is charged in", async () => {
  const deps = dependencies();
  await chargeInStoreSale(input(), access, deps);
  expect(deps.createOrder).toHaveBeenCalledWith(expect.objectContaining({ place: { kind: "register", branchId: miraflores.id } }), expect.anything());
});

test("charging refuses a seller who does not sell in the register's branch", async () => {
  const deps = dependencies({ sellerSellsIn: async () => ok(false) });
  expect(await chargeInStoreSale(input(), access, deps)).toMatchObject({ success: false, error: { code: "SELLER_NOT_IN_BRANCH" } });
  expect(deps.createOrder).not.toHaveBeenCalled();
});

test("charging refuses a person who does not sell in the register's branch", async () => {
  const deps = dependencies({ loadWorkplaces: async () => ok(workplaces({ sellsIn: [main] })) });
  expect(await chargeInStoreSale(input(), access, deps)).toMatchObject({ success: false, error: { code: "BRANCH_NOT_ALLOWED" } });
  expect(deps.createOrder).not.toHaveBeenCalled();
});

test("with the feature off, the register of another branch reads as closed", async () => {
  const deps = dependencies({ loadWorkplaces: async () => ok(workplaces({ enabled: false, sellsIn: [main] })) });
  expect(await chargeInStoreSale(input(), access, deps)).toMatchObject({ success: false, error: { code: "REGISTER_CLOSED" } });
  expect(deps.createOrder).not.toHaveBeenCalled();
});
