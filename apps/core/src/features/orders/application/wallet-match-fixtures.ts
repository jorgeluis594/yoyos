import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { WalletProvider } from "@shared/wallet-providers";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, OrderId, OrderItemId, PaymentId, UserId } from "@core/src/features/orders/domain/order";
import { buildPendingOrder, orderStateMachine, type OrderAggregate, type Payment } from "@core/src/features/orders/domain/order-state-machine";
import { reportPayment, type ImageId, type WalletPaymentId } from "@core/src/features/orders/domain/payment";
import { reportForMatch, type NamedReport, type NamedReportForMatch, type NamedWalletPayment } from "@core/src/features/orders/domain/wallet-match";
import type { NameMatchRules } from "@core/src/features/orders/domain/name-match";
import type { PaymentMethodSnapshotSource } from "@core/src/features/orders/domain/payment-method-snapshot";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { DeductionOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import type { ConfirmWalletPaymentDependencies, ConsumedWalletPayment } from "@core/src/features/orders/application/confirm-wallet-payment";
import type { MatchWalletPaymentDependencies } from "@core/src/features/orders/application/match-wallet-payment";
import { confirmWalletPayment } from "@core/src/features/orders/application/confirm-wallet-payment";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const companyId = id(1) as CompanyId;
export const now = new Date("2026-12-07T10:43:00Z");
export const walletId = (n: number) => id(300 + n) as WalletPaymentId;
export const orderIdOf = (n: number) => id(100 + n) as OrderId;
export const paymentIdOf = (n: number) => id(200 + n) as PaymentId;
const variantId = id(5) as VariantId;
/** Test data of its own: the application layer never imports a country module. */
export const rules: NameMatchRules = { particles: new Set(["de", "del", "la", "las", "los", "y", "e"]) };
export const defaultBuyer = "Lucía Quispe";
export const defaultSender = "Lucía Quispe Mamani";

type StoredWalletPayment = { id: WalletPaymentId; provider: WalletProvider; amount: Money; code: string | null; occurredAt: Date; senderName: string; consumed: boolean };

/** An in-memory company: orders, read payments and the transaction semantics of `withinTransaction` (a failed Result rolls everything back). */
export function createWorld(options: { outcome?: DeductionOutcome; failPersistence?: boolean; limits?: { seedReports: number; seedBudgetMs: number }; clock?: () => Date } = {}) {
  let orders = new Map<OrderId, OrderAggregate>();
  let wallets = new Map<WalletPaymentId, StoredWalletPayment>();
  /** The current wallet methods of the company (a payment attaches one only when it is the single wallet of its provider). */
  const walletMethods: PaymentMethodSnapshotSource[] = [];
  const published: unknown[] = [];
  const locked: OrderId[] = [];
  let transactions = 0;
  const outcome = options.outcome ?? { kind: "deducted", stock: new Map(), deductedAt: now, warehouseId: "00000000-0000-4000-8000-0000000000aa" as WarehouseId };

  function addOrder(n: number, total = 25, createdAt = new Date("2026-12-07T10:30:00Z"), buyerName: string | null = defaultBuyer): OrderAggregate {
    const built = buildPendingOrder({ branchId: testBranchId, number: (1000 + n) as OrderNumber, id: orderIdOf(n), companyId, sellerId: "seller-1" as UserId, customer: { kind: "general_public" }, createdAt,
      items: [{ id: id(400 + n) as OrderItemId, variantId, productName: "Item", variantAttributes: {}, sku: null, quantity: 1, unitPrice: { amount: total, currency: "PEN" } }] });
    if (!built.success) throw new Error("Invalid fixture order");
    const withBuyer = { ...built.data, buyer: buyerName === null ? null : { contactId: null, name: buyerName, phone: "+51987654321" } };
    orders.set(withBuyer.id, withBuyer);
    return withBuyer;
  }
  function addReport(n: number): void {
    const order = orders.get(orderIdOf(n));
    if (!order) throw new Error("Missing fixture order");
    const reported = reportPayment({ id: paymentIdOf(n), orderId: order.id, currency: order.total.currency, receiptImageId: id(500 + n) as ImageId, reportedAt: now }, null);
    if (!reported.success || reported.data.status !== "reported") throw new Error("Invalid fixture report");
    const next = orderStateMachine.addReportedPayment(order, reported.data);
    if (!next.success) throw new Error("Invalid fixture report");
    orders.set(order.id, next.data);
  }
  function addWallet(n: number, amount = 25, occurredAt = new Date("2026-12-07T10:42:00Z"), code: string | null = "482", senderName = defaultSender): WalletPaymentId {
    wallets.set(walletId(n), { id: walletId(n), provider: "yape", amount: { amount, currency: "PEN" }, code, occurredAt, senderName, consumed: false });
    return walletId(n);
  }
  const order = (n: number) => orders.get(orderIdOf(n)) as OrderAggregate;
  const payment = (n: number): Payment => order(n).payments.find((item) => item.id === paymentIdOf(n)) as Payment;
  const wallet = (n: number) => wallets.get(walletId(n));
  const setOrder = (next: OrderAggregate) => { orders.set(next.id, next); };

  const sinceOf = (since: Date) => (item: StoredWalletPayment) => !item.consumed && item.occurredAt.getTime() >= since.getTime();
  const namedOf = (item: StoredWalletPayment): NamedWalletPayment => ({ id: item.id, provider: item.provider, amount: item.amount, code: item.code, occurredAt: item.occurredAt, senderName: item.senderName });
  const eligible = (item: OrderAggregate): boolean => !item.cancelled && !item.payments.some((p) => p.status === "confirmed");
  const reportOf = (item: OrderAggregate, p: Payment): NamedReport => ({ orderId: item.id, paymentId: p.id, orderCreatedAt: item.createdAt, total: item.total,
    buyerName: item.buyer?.name ?? null, noticed: p.status === "reported" && p.data.amountMismatch !== undefined, waitingForDetails: false });

  const confirmDeps: ConfirmWalletPaymentDependencies = {
    findOrderForUpdate: async (orderId) => { locked.push(orderId); return ok(orders.get(orderId) ?? null); },
    consumeWalletPayment: async (walletPaymentId, since, consumedAt): Promise<Result<ConsumedWalletPayment | null, never>> => {
      const found = wallets.get(walletPaymentId);
      if (!found || !sinceOf(since)(found)) return ok(null);
      void consumedAt;
      wallets.set(walletPaymentId, { ...found, consumed: true });
      return ok({ provider: found.provider, amount: found.amount, code: found.code, occurredAt: found.occurredAt });
    },
    findSingleWalletOfProvider: async (provider) => {
      const same = walletMethods.filter((method) => method.kind === "digital_wallet" && method.walletProvider === provider);
      return ok(same.length === 1 ? same[0] : null);
    },
    updatePayment: async (next) => {
      const current = orders.get(next.orderId);
      const existing = current?.payments.find((p) => p.id === next.id);
      if (!current || existing?.status !== "reported") return err({ code: "PAYMENT_CONFLICT", message: "Payment changed during update" });
      orders.set(current.id, { ...current, payments: current.payments.map((p) => p.id === next.id ? next : p) });
      return ok(null);
    },
    saveCompletion: async () => ok(null),
    settleUnreviewedChanges: async () => ok(null),
    publishPaymentConfirmed: async (event) => { published.push(event); return ok(outcome); },
    findVariantStock: async (due) => ok(new Map(due.map((order) => [order.id, new Map([[variantId, 3n]])]))),
    clock: () => now,
  };
  const confirmStep = (input: Parameters<typeof confirmWalletPayment>[0]) => confirmWalletPayment(input, confirmDeps);

  async function transaction<T, E extends { code: string; message: string }>(_company: CompanyId, work: () => Promise<Result<T, E>>): Promise<Result<T, E | { code: "PERSISTENCE_UNAVAILABLE"; message: string }>> {
    if (options.failPersistence) return err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" });
    transactions += 1;
    const before = { orders: new Map(orders), wallets: new Map(wallets), published: published.length };
    const result = await work();
    if (!result.success) { orders = before.orders; wallets = before.wallets; published.length = before.published; }
    return result;
  }

  const findReportForMatch = async (orderId: OrderId, paymentId: PaymentId): Promise<Result<NamedReportForMatch | null, never>> => {
    const found = orders.get(orderId);
    return ok(found ? reportForMatch(found, paymentId) : null);
  };
  const matchDeps: MatchWalletPaymentDependencies = {
    transaction,
    findReportForMatch,
    findOrderForUpdate: confirmDeps.findOrderForUpdate as MatchWalletPaymentDependencies["findOrderForUpdate"],
    findPairablePayments: async ({ since, after, currency }) => ok([...wallets.values()].filter((item) => sinceOf(since)(item) && item.occurredAt > after && item.amount.currency === currency).map(namedOf)),
    findPairablePayment: async (walletPaymentId, since) => { const found = wallets.get(walletPaymentId); return ok(found && sinceOf(since)(found) ? namedOf(found) : null); },
    findEligibleReportsBefore: async (before, currency) => ok([...orders.values()].filter((item) => eligible(item) && item.createdAt < before && item.total.currency === currency)
      .flatMap((item) => item.payments.filter((p) => p.status === "reported").map((p) => reportOf(item, p)))),
    updatePayment: confirmDeps.updatePayment,
    confirm: confirmStep,
    clock: options.clock ?? (() => now),
    limits: options.limits ?? { seedReports: 20, seedBudgetMs: 20_000 },
  };
  const addWalletMethod = (method: PaymentMethodSnapshotSource) => { walletMethods.push(method); };
  return { addOrder, addReport, addWallet, addWalletMethod, order, payment, wallet, setOrder, published, locked, transactionCount: () => transactions, matchDeps, findReportForMatch, confirmDeps, confirmStep, transaction };
}
