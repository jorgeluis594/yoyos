import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { add, type Money } from "@shared/money";
import type { CompanyId, OrderId, PaymentId, RegisterShiftId, UserId } from "@core/src/features/orders/domain/order";
import type { OrderCustomerInput } from "@core/src/features/orders/domain/order-customer";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { CreateOrderInput } from "@core/src/features/orders/application/create-order";
import type { CreateCompleteOrderError, CreateCompleteOrderInput, PricedLine } from "@core/src/features/orders/application/create-complete-order";
import type { OrderWithStockDue } from "@core/src/features/orders/domain/stock-deduction";
import type { Branch, BranchId } from "@core/src/features/branches/domain/branch";
import type { Workplaces } from "@core/src/features/branches/domain/workplaces";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { ActivePerson } from "@core/src/features/users/infrastructure/active-people-repository";
import type { Permission } from "@core/src/features/users/domain/role-permissions";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { VoucherChoice, VoucherRefusal } from "@core/src/features/invoicing/application/voucher-check";

/** Payments are recorded one by one while the company counter is locked, so their number is limited (initial value, adjustable). */
export const maxInStorePayments = 20;

export type InStorePayment = Readonly<{ paymentId: PaymentId; paymentMethodId: PaymentMethodId; amount: Money }>;
export type { VoucherChoice };
export type ChargeInStoreSaleInput = Readonly<{
  orderId: OrderId;
  shiftId: RegisterShiftId;
  sellerId: UserId;
  customer?: OrderCustomerInput;
  items: CreateOrderInput["items"];
  expectedTotal: Money;
  payments: readonly [InStorePayment, ...InStorePayment[]];
  voucher: VoucherChoice;
}>;
export type InStoreSaleAccess = Readonly<{ companyId: CompanyId; userId: UserId; country: string }>;
/** What a charge also needs of who makes it: in which branches they sell. */
export type ChargeAccess = InStoreSaleAccess & Readonly<{ permissions: readonly Permission[]; features: readonly string[] }>;
export type ChargedSale = Readonly<{ orderId: OrderId; number: number; total: Money }>;

type ReadFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ShortLine = Readonly<{ variantId: VariantId; available: number }>;
export type ChargeInStoreSaleError =
  | Readonly<{ code: "INVALID_SALE" | "PAYMENTS_DO_NOT_MATCH" | "REGISTER_CLOSED" | "SELLER_NOT_ACTIVE" | "BRANCH_NOT_ALLOWED" | "SELLER_NOT_IN_BRANCH" | "ORDER_ALREADY_EXISTS"; message: string }>
  | Readonly<{ code: "TOTAL_CHANGED"; message: string; total: Money; lines: readonly PricedLine[] }>
  | Readonly<{ code: "INSUFFICIENT_STOCK"; message: string; lines: readonly ShortLine[] }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; message: string; variantId: VariantId }>
  | Readonly<{ code: "PAYMENT_METHOD_NOT_FOUND"; message: string; paymentMethodId: PaymentMethodId }>
  | VoucherRefusal
  | ReadFailure;

export type ChargeInStoreSaleDependencies = Readonly<{
  transaction: (work: () => Promise<Result<ChargedSale, ChargeInStoreSaleError>>) => Promise<Result<ChargedSale, ChargeInStoreSaleError>>;
  /** Only inside the transaction: shares the open shift until it ends; `null` when it is not open. */
  lockOpenShift: (shiftId: RegisterShiftId) => Promise<Result<Readonly<{ branchId: BranchId }> | null, ReadFailure>>;
  /** Where the person who charges works; inside the transaction, so a removal that committed first is seen. */
  loadWorkplaces: (access: ChargeAccess) => Promise<Result<Workplaces, ReadFailure>>;
  findActivePerson: (userId: UserId) => Promise<Result<ActivePerson | null, ReadFailure>>;
  /** Whether the «Vendedor» sells in this branch. */
  sellerSellsIn: (seller: ActivePerson, branchId: BranchId) => Promise<Result<boolean, ReadFailure>>;
  /** The methods the company offers now; deleted ones are not among them. */
  listCurrentPaymentMethods: (access: InStoreSaleAccess) => Promise<Result<ReadonlySet<string>, ReadFailure>>;
  /** The checks issuing makes before numbering: nothing is recorded for a voucher that could not be issued. */
  checkVoucher: (input: Readonly<{ choice: VoucherChoice; total: Money }>, access: InStoreSaleAccess) => Promise<Result<null, VoucherRefusal | ReadFailure>>;
  createOrder: (input: CreateCompleteOrderInput, access: Readonly<{ companyId: CompanyId; userId: UserId }>) => Promise<Result<OrderWithStockDue, CreateCompleteOrderError>>;
  /** Stock today of the sellable variants in a warehouse; unsellable ones are absent. */
  findSellableVariantStock: (warehouseId: WarehouseId, variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, number>, ReadFailure>>;
}>;

function paymentsMatch(input: ChargeInStoreSaleInput): boolean {
  let paid: Money = { amount: 0, currency: input.expectedTotal.currency };
  for (const payment of input.payments) {
    const sum = add(payment.amount)(paid);
    if (!sum.success) return false;
    paid = sum.data;
  }
  return paid.amount === input.expectedTotal.amount;
}

function refusalOf(error: CreateCompleteOrderError): ChargeInStoreSaleError {
  switch (error.code) {
    case "TOTAL_CHANGED":
      return "lines" in error ? { code: error.code, message: error.message, total: error.total, lines: error.lines } : { code: "INVALID_SALE", message: error.message };
    case "VARIANT_NOT_FOUND": return { code: error.code, message: error.message, variantId: ("variantId" in error ? error.variantId : "") as VariantId };
    case "PAYMENT_METHOD_NOT_FOUND":
      return { code: error.code, message: error.message, paymentMethodId: ("paymentMethodId" in error ? error.paymentMethodId : "") as PaymentMethodId };
    case "INSUFFICIENT_STOCK": return { code: error.code, message: error.message, lines: [] };
    case "ORDER_ALREADY_EXISTS": case "PERSISTENCE_UNAVAILABLE": case "INVALID_STORED_DATA": return { code: error.code, message: error.message };
    default: return { code: "INVALID_SALE", message: error.message };
  }
}

/** Every line that asks for more than there is, with what there is; read after the rollback. */
async function shortLines(input: ChargeInStoreSaleInput, warehouseId: WarehouseId, message: string, deps: ChargeInStoreSaleDependencies): Promise<ChargeInStoreSaleError> {
  const stock = await deps.findSellableVariantStock(warehouseId, input.items.map((item) => item.variantId));
  if (!stock.success) return stock.error;
  const lines = input.items.flatMap(({ variantId, quantity }) => {
    const available = stock.data.get(variantId);
    return available !== undefined && quantity > available ? [{ variantId, available }] : [];
  });
  return { code: "INSUFFICIENT_STOCK", message, lines };
}

/**
 * The branch of the register a person may charge in. With the feature off only the main branch's register exists, so a shift of another
 * one reads as closed and the screen reads the main register.
 */
function chargingBranch(shiftBranchId: BranchId, { enabled, main, sellsIn }: Workplaces): Result<Branch, ChargeInStoreSaleError> {
  if (!enabled && shiftBranchId !== main.id) return err({ code: "REGISTER_CLOSED", message: "The register is closed" });
  const branch = sellsIn.find((candidate) => candidate.id === shiftBranchId);
  return branch ? ok(branch) : err({ code: "BRANCH_NOT_ALLOWED", message: "The branch is not one of yours" });
}

/** One transaction records the order, its payments, its stock movements and its place in the open shift, or nothing. */
export async function chargeInStoreSale(input: ChargeInStoreSaleInput, access: ChargeAccess,
  deps: ChargeInStoreSaleDependencies): Promise<Result<ChargedSale, ChargeInStoreSaleError>> {
  if (!paymentsMatch(input)) return err({ code: "PAYMENTS_DO_NOT_MATCH", message: "The payments do not add up to the total" });
  const methods = await deps.listCurrentPaymentMethods(access);
  if (!methods.success) return methods;
  const deleted = input.payments.find((payment) => !methods.data.has(payment.paymentMethodId));
  if (deleted) return err({ code: "PAYMENT_METHOD_NOT_FOUND", message: "Payment method is not available", paymentMethodId: deleted.paymentMethodId });
  const voucher = await deps.checkVoucher({ choice: input.voucher, total: input.expectedTotal }, access);
  if (!voucher.success) return voucher;
  let warehouseId: WarehouseId | null = null;
  const charged = await deps.transaction(async () => {
    const shift = await deps.lockOpenShift(input.shiftId);
    if (!shift.success) return shift;
    if (!shift.data) return err({ code: "REGISTER_CLOSED", message: "The register is closed" });
    const workplaces = await deps.loadWorkplaces(access);
    if (!workplaces.success) return workplaces;
    const branch = chargingBranch(shift.data.branchId, workplaces.data);
    if (!branch.success) return branch;
    warehouseId = branch.data.warehouse.id;
    const seller = await deps.findActivePerson(input.sellerId);
    if (!seller.success) return seller;
    if (!seller.data) return err({ code: "SELLER_NOT_ACTIVE", message: "The seller is not active" });
    if (workplaces.data.enabled) {
      const sells = await deps.sellerSellsIn(seller.data, branch.data.id);
      if (!sells.success) return sells;
      if (!sells.data) return err({ code: "SELLER_NOT_IN_BRANCH", message: "The seller does not sell in this branch" });
    }
    const created = await deps.createOrder({
      id: input.orderId, items: input.items, place: { kind: "register", branchId: branch.data.id }, pricing: "regular", ...(input.customer ? { customer: input.customer } : {}), source: "seller_sale",
      inStore: { shiftId: input.shiftId, sellerId: input.sellerId, expectedTotal: input.expectedTotal },
      payments: input.payments.map(({ paymentId, paymentMethodId, amount }) => ({ paymentId, amount, deductStockIfPartial: false,
        choice: { kind: "listed" as const, paymentMethodId } })),
      deliverImmediately: true,
    }, { companyId: access.companyId, userId: access.userId });
    if (!created.success) return err(refusalOf(created.error));
    const { id, number, total } = created.data.order;
    return ok({ orderId: id, number, total });
  });
  if (!charged.success && charged.error.code === "INSUFFICIENT_STOCK" && warehouseId) return err(await shortLines(input, warehouseId, charged.error.message, deps));
  return charged;
}
