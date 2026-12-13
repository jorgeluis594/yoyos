import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { WalletProvider } from "@shared/wallet-providers";
import type { CompanyId, OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import { orderStateMachine } from "@core/src/features/orders/domain/order-state-machine";
import { paymentMethodSnapshot, type PaymentMethodSnapshotSource } from "@core/src/features/orders/domain/payment-method-snapshot";
import { confirmPayment, type ConfirmationActor, type WalletPaymentId } from "@core/src/features/orders/domain/payment";
import { isCandidate, walletMatchWindowMs } from "@core/src/features/orders/domain/wallet-match";
import { describeOrderStockDue, orderWithStockDue, type StockEventResult, type StockReader } from "@core/src/features/orders/application/describe-order-stock-due";
import type { RegisterPaymentDependencies, RegisterPaymentError } from "@core/src/features/orders/application/register-payment";

/** What a used read payment held before its row was erased; the sender never reaches `orders`. */
export type ConsumedWalletPayment = Readonly<{ provider: WalletProvider; amount: Money; code: string | null; occurredAt: Date }>;
export type WalletPaymentUnavailable = Readonly<{ code: "WALLET_PAYMENT_UNAVAILABLE"; message: string }>;
/** Automatic mode only: the report was decided, the order changed or the read payment was used meanwhile. The transaction rolls back and nothing was written. */
export type WalletPaymentRaced = Readonly<{ code: "WALLET_MATCH_RACED"; message: string }>;
export type ConfirmWalletPaymentError = RegisterPaymentError | WalletPaymentUnavailable | WalletPaymentRaced;
export type ConfirmWalletPaymentInput = Readonly<{ companyId: CompanyId; orderId: OrderId; paymentId: PaymentId; walletPaymentId: WalletPaymentId;
  actor: ConfirmationActor; mode: "automatic" | "seller" }>;
export type ConfirmWalletPaymentOutput = StockEventResult & Readonly<{ replayed: boolean }>;
export type ConfirmWalletPaymentDependencies = Readonly<{
  findOrderForUpdate: RegisterPaymentDependencies["findOrderForUpdate"];
  consumeWalletPayment: (id: WalletPaymentId, since: Date, consumedAt: Date) => Promise<Result<ConsumedWalletPayment | null, RegisterPaymentError>>;
  updatePayment: RegisterPaymentDependencies["updatePayment"];
  saveCompletion: RegisterPaymentDependencies["saveCompletion"];
  settleUnreviewedChanges: RegisterPaymentDependencies["settleUnreviewedChanges"];
  publishPaymentConfirmed: RegisterPaymentDependencies["publishPaymentConfirmed"];
  /** The current wallet of the provider when exactly one exists (hidden ones count), else null. */
  findSingleWalletOfProvider: (provider: WalletProvider, companyId: CompanyId) => Promise<Result<PaymentMethodSnapshotSource | null, RegisterPaymentError>>;
  findVariantStock: StockReader;
  clock: () => Date;
}>;
/** The step both automatic matching and **Es este pago** share. It runs inside the caller's transaction and needs the order lock it takes itself. */
export type ConfirmWalletPaymentStep = (input: ConfirmWalletPaymentInput) => Promise<Result<ConfirmWalletPaymentOutput, ConfirmWalletPaymentError>>;

const raced: WalletPaymentRaced = { code: "WALLET_MATCH_RACED", message: "The report or the read payment changed while matching" };

export async function confirmWalletPayment(input: ConfirmWalletPaymentInput, deps: ConfirmWalletPaymentDependencies): Promise<Result<ConfirmWalletPaymentOutput, ConfirmWalletPaymentError>> {
  const automatic = input.mode === "automatic";
  /** Automatic confirmations never fail loudly: a refusal is the other side winning the race. */
  const refuse = (error: ConfirmWalletPaymentError): Result<never, ConfirmWalletPaymentError> => err(automatic ? raced : error);
  const found = await deps.findOrderForUpdate(input.orderId, input.companyId);
  if (!found.success) return found;
  if (!found.data) return refuse({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
  const order = found.data;
  const existing = order.payments.find((item) => item.id === input.paymentId) ?? null;
  if (existing?.status === "confirmed" && existing.data.walletPayment?.id === input.walletPaymentId) {
    if (automatic) return err(raced);
    const described = await describeOrderStockDue([order], { readStock: deps.findVariantStock, inSnapshot: (read) => read() });
    return described.success ? ok({ order, stockDue: described.data.get(order.id) ?? null, outcome: null, replayed: true }) : described;
  }
  if (!existing) return refuse({ code: "PAYMENT_NOT_FOUND", message: "Reported payment is unavailable" });
  if (existing.status !== "reported") return refuse({ code: "PAYMENT_CONFLICT", message: "Payment was already reviewed" });
  if (order.cancelled) return refuse({ code: "ORDER_CANCELLED", message: "Order is cancelled" });
  if (automatic && order.payments.some((item) => item.status === "confirmed")) return err(raced);
  const now = deps.clock();
  const consumed = await deps.consumeWalletPayment(input.walletPaymentId, new Date(now.getTime() - walletMatchWindowMs), now);
  if (!consumed.success) return consumed;
  if (!consumed.data) return refuse({ code: "WALLET_PAYMENT_UNAVAILABLE", message: "The read payment is used or expired" });
  const read = consumed.data;
  // The same rule the candidates list applies, against the locked order: a stale pick never uses up a read payment meant for another order. The rollback leaves it unused.
  const candidate = { id: input.walletPaymentId, provider: read.provider, amount: read.amount, occurredAt: read.occurredAt };
  if (!isCandidate(candidate, { orderId: order.id, paymentId: existing.id, orderCreatedAt: order.createdAt, total: order.total }, now))
    return refuse({ code: "WALLET_PAYMENT_UNAVAILABLE", message: "The read payment is not a candidate of this report" });
  // A wallet added or deleted meanwhile changes only whether the method is attached, never whether the payment is confirmed.
  const wallet = await deps.findSingleWalletOfProvider(read.provider, input.companyId);
  if (!wallet.success) return wallet;
  const method = wallet.data ? paymentMethodSnapshot(wallet.data) : null;
  const confirmed = confirmPayment({ id: input.paymentId, orderId: input.orderId, source: "buyer_report", amount: read.amount, method: "digital_wallet",
    walletProvider: read.provider, ...(method ? { paymentMethod: method.paymentMethod } : {}), deductStockIfPartial: false, confirmedBy: input.actor, confirmedAt: now,
    walletPayment: { id: input.walletPaymentId, code: read.code, occurredAt: read.occurredAt } }, existing);
  if (!confirmed.success) return confirmed;
  const next = orderStateMachine.registerPayment(order, confirmed.data);
  if (!next.success) return next;
  const saved = await deps.updatePayment(confirmed.data, input.companyId, "reported");
  if (!saved.success) return saved;
  if (next.data.completedAt && !order.completedAt) {
    const completed = await deps.saveCompletion(input.orderId, input.companyId, next.data.completedAt);
    if (!completed.success) return completed;
    const settled = await deps.settleUnreviewedChanges(input.orderId, next.data.completedAt);
    if (!settled.success) return settled;
  }
  const outcome = await deps.publishPaymentConfirmed({ companyId: input.companyId, orderId: input.orderId, paymentId: input.paymentId });
  if (!outcome.success) return outcome;
  const described = await orderWithStockDue(next.data, outcome.data, deps.findVariantStock);
  return described.success ? ok({ ...described.data, replayed: false }) : described;
}
