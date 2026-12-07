import { z } from "zod";
import { currencies, type Currency, type Money } from "@shared/money";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { walletProviderFitsMethod, walletProviderSchema, type WalletProvider } from "@shared/wallet-providers";
import type { OrderId, PaymentId, UserId } from "@core/src/features/orders/domain/order";

export type ImageId = string & { readonly __brand: "ImageId" };
export type PaymentMethod = "digital_wallet" | "bank_transfer";
/** Only digital wallet payments have a provider; payments saved before providers existed have none. */
export type { WalletProvider };
export type ReportData = Readonly<{ receiptImageId: ImageId; reportedAt: Date }>;
export type PaymentEvidence = Readonly<{ kind: "manual" }> | Readonly<{ kind: "buyer_report"; report: ReportData }>;
/** `system` is a confirmation without a person (automatic); `legacy` means "before actors were recorded". */
export type ConfirmationActor = Readonly<{ kind: "seller"; userId: UserId }> | Readonly<{ kind: "system" }> | Readonly<{ kind: "legacy" }>;
export type WalletPaymentId = string & { readonly __brand: "WalletPaymentId" };
/** What the order keeps of the read payment that confirmed it, after the read payment is gone; the sender is not kept. */
export type WalletPaymentReference = Readonly<{ id: WalletPaymentId; code: string | null; occurredAt: Date }>;
export type ConfirmationData = Readonly<{ confirmedAt: Date; confirmedBy: ConfirmationActor; evidence: PaymentEvidence; walletPayment?: WalletPaymentReference }>;
type PaymentIdentity = Readonly<{ id: PaymentId; orderId: OrderId }>;
/** The read payment behind the notice, kept so it survives its one-hour deletion. No sender. */
export type AmountMismatch = Readonly<{ provider: WalletProvider; amount: Money; code: string | null; occurredAt: Date }>;
export type ReportedPayment = PaymentIdentity & Readonly<{ status: "reported"; currency: Currency; amount: null; method: null; walletProvider?: undefined;
  data: ReportData & Readonly<{ amountMismatch?: AmountMismatch }> }>;
export type ConfirmedPayment = PaymentIdentity & Readonly<{ status: "confirmed"; amount: Money; method: PaymentMethod; walletProvider?: WalletProvider;
  /** The seller asked to deduct stock even if this payment leaves the order partially paid. */
  deductStockIfPartial: boolean; data: ConfirmationData }>;
export type VoidedPayment = PaymentIdentity & Readonly<{ status: "voided"; amount: Money; method: PaymentMethod; walletProvider?: WalletProvider; deductStockIfPartial: boolean; data: ConfirmationData & Readonly<{ voidedAt: Date; voidedBy: UserId }> }>;
export type RejectionReason = string & { readonly __brand: "RejectionReason" };
export type RejectedPayment = PaymentIdentity & Readonly<{ status: "rejected"; currency: Currency; amount: null; method: null; walletProvider?: undefined;
  data: Readonly<{ report: ReportData; rejectedAt: Date; rejectedBy: UserId; reason: RejectionReason | null }> }>;
export type Payment = ReportedPayment | ConfirmedPayment | VoidedPayment | RejectedPayment;
export type Rejection = Readonly<{ rejectedBy: UserId; rejectedAt: Date; reason: RejectionReason | null }>;
export const maxRejectionReasonLength = 200;
export type PaymentError = Readonly<{ code: "INVALID_PAYMENT" | "CURRENCY_MISMATCH" | "PAYMENT_CONFLICT" | "INVALID_TRANSITION" | "PAYMENT_NOT_FOUND"; message: string }>;

const uuid = z.uuid();
const date = z.date().refine((value) => Number.isFinite(value.getTime()));
const money = z.strictObject({ amount: z.number().finite().positive().refine((value) => /^\d+(?:\.\d{1,2})?$/.test(value.toString()) &&
  BigInt(value.toFixed(2).replace(".", "")) <= 999999999999999n), currency: z.enum(currencies) });
const report = z.strictObject({ receiptImageId: uuid, reportedAt: date });
const amountMismatch = z.strictObject({ provider: walletProviderSchema, amount: money, code: z.string().regex(/^[A-Za-z0-9]{1,12}$/).nullable(), occurredAt: date });
const actor = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("seller"), userId: z.string().min(1) }), z.strictObject({ kind: z.literal("system") }), z.strictObject({ kind: z.literal("legacy") })]);
const evidence = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("manual") }), z.strictObject({ kind: z.literal("buyer_report"), report })]);
export const rejectionDataSchema = z.strictObject({ report, rejectedAt: date, rejectedBy: z.string().min(1),
  reason: z.string().min(1).max(maxRejectionReasonLength).nullable() });
const walletPaymentReference = z.strictObject({ id: uuid, code: z.string().nullable(), occurredAt: date });
const confirmation = z.strictObject({ confirmedAt: date, confirmedBy: actor, evidence, walletPayment: walletPaymentReference.optional() });
const identity = { id: uuid, orderId: uuid };
const payment = z.discriminatedUnion("status", [
  z.strictObject({ ...identity, status: z.literal("reported"), currency: z.enum(currencies), amount: z.null(), method: z.null(), data: report.extend({ amountMismatch: amountMismatch.optional() }) }),
  z.strictObject({ ...identity, status: z.literal("confirmed"), amount: money, method: z.enum(["digital_wallet", "bank_transfer"]), walletProvider: walletProviderSchema.optional(), deductStockIfPartial: z.boolean(), data: confirmation })
    .refine(walletProviderFitsMethod),
  z.strictObject({ ...identity, status: z.literal("voided"), amount: money, method: z.enum(["digital_wallet", "bank_transfer"]),
    walletProvider: walletProviderSchema.optional(), deductStockIfPartial: z.boolean(), data: confirmation.extend({ voidedAt: date, voidedBy: z.string().min(1) }) })
    .refine(walletProviderFitsMethod),
  z.strictObject({ ...identity, status: z.literal("rejected"), currency: z.enum(currencies), amount: z.null(), method: z.null(), data: rejectionDataSchema }),
]);

export function parsePayment(value: unknown): Result<Payment, PaymentError> {
  const parsed = payment.safeParse(value);
  return parsed.success ? ok(parsed.data as Payment) : err({ code: "INVALID_PAYMENT", message: "Invalid payment" });
}

/** The report a decision keeps: the notice belongs to the pending report and is dropped when it is decided. */
const reportOf = (data: ReportData): ReportData => ({ receiptImageId: data.receiptImageId, reportedAt: data.reportedAt });

/** The pending report with the notice. Refuses a payment that is not reported, already has a notice, or a notice in another currency. */
export function noticeAmountMismatch(payment: Payment, notice: AmountMismatch): Result<ReportedPayment, PaymentError> {
  if (payment.status !== "reported") return err({ code: "PAYMENT_CONFLICT", message: "Only a reported payment can carry the notice" });
  if (payment.data.amountMismatch) return err({ code: "PAYMENT_CONFLICT", message: "Reported payment already has the notice" });
  if (payment.currency !== notice.amount.currency) return err({ code: "CURRENCY_MISMATCH", message: "Notice currency differs from report" });
  const parsed = parsePayment({ ...payment, data: { ...payment.data, amountMismatch: notice } });
  return parsed.success && parsed.data.status === "reported" ? ok(parsed.data) : parsed.success
    ? err({ code: "INVALID_PAYMENT", message: "Invalid notice" }) : parsed;
}

export function reportPayment(input: { id: PaymentId; orderId: OrderId; currency: Currency; receiptImageId: ImageId; reportedAt: Date },
  existing: Payment | null): Result<Payment, PaymentError> {
  if (existing) {
    const receipt = existing.status === "reported" ? existing.data.receiptImageId :
      existing.status === "rejected" ? existing.data.report.receiptImageId :
      existing.data.evidence.kind === "buyer_report" ? existing.data.evidence.report.receiptImageId : null;
    const currency = existing.status === "reported" || existing.status === "rejected" ? existing.currency : existing.amount.currency;
    if (existing.id === input.id && existing.orderId === input.orderId && currency === input.currency && receipt === input.receiptImageId)
      return ok(existing);
    return err({ code: "PAYMENT_CONFLICT", message: "Payment ID has different evidence" });
  }
  return parsePayment({ id: input.id, orderId: input.orderId, status: "reported", currency: input.currency,
    amount: null, method: null, data: { receiptImageId: input.receiptImageId, reportedAt: input.reportedAt } });
}

export function confirmPayment(input: { id: PaymentId; orderId: OrderId; source: "manual" | "buyer_report";
  amount: Money; method: PaymentMethod; walletProvider?: WalletProvider; deductStockIfPartial: boolean; confirmedBy: ConfirmationActor; walletPayment?: WalletPaymentReference; confirmedAt: Date }, existing: Payment | null): Result<ConfirmedPayment, PaymentError> {
  if (existing && (existing.id !== input.id || existing.orderId !== input.orderId)) return err({ code: "PAYMENT_CONFLICT", message: "Payment belongs to another order" });
  if (existing?.status === "voided") return err({ code: "INVALID_TRANSITION", message: "Voided payment cannot be confirmed" });
  if (existing?.status === "rejected") return err({ code: "PAYMENT_CONFLICT", message: "Rejected payment cannot be confirmed" });
  if (existing?.status === "reported" && input.source !== "buyer_report") return err({ code: "PAYMENT_CONFLICT", message: "Reported payment requires report confirmation" });
  if (existing?.status === "reported" && existing.currency !== input.amount.currency)
    return err({ code: "CURRENCY_MISMATCH", message: "Payment currency differs from report" });
  if (!existing && input.source === "buyer_report") return err({ code: "PAYMENT_NOT_FOUND", message: "Reported payment is unavailable" });
  if (existing?.status === "confirmed") {
    if (existing.amount.amount === input.amount.amount && existing.amount.currency === input.amount.currency &&
      existing.method === input.method && existing.walletProvider === input.walletProvider && existing.data.evidence.kind === input.source &&
      existing.data.walletPayment?.id === input.walletPayment?.id) return ok(existing);
    return err({ code: "PAYMENT_CONFLICT", message: "Payment ID has different confirmation" });
  }
  const candidate = { id: input.id, orderId: input.orderId, status: "confirmed", amount: input.amount, method: input.method,
    ...(input.walletProvider ? { walletProvider: input.walletProvider } : {}), deductStockIfPartial: input.deductStockIfPartial, data: { confirmedAt: input.confirmedAt, confirmedBy: input.confirmedBy,
      ...(input.walletPayment ? { walletPayment: input.walletPayment } : {}),
      evidence: existing ? { kind: "buyer_report", report: reportOf(existing.data) } : { kind: "manual" } } };
  const parsed = parsePayment(candidate);
  return parsed.success && parsed.data.status === "confirmed" ? ok(parsed.data) : parsed.success
    ? err({ code: "INVALID_PAYMENT", message: "Invalid confirmation" }) : parsed;
}

export function voidPayment(existing: Payment, voidedBy: UserId, voidedAt: Date): Result<VoidedPayment, PaymentError> {
  if (existing.status === "voided") return ok(existing);
  if (existing.status === "reported") return err({ code: "INVALID_TRANSITION", message: "Reported payment cannot be voided" });
  if (existing.status === "rejected") return err({ code: "INVALID_TRANSITION", message: "Rejected payment cannot be voided" });
  const parsed = parsePayment({ ...existing, status: "voided", data: { ...existing.data, voidedAt, voidedBy } });
  return parsed.success && parsed.data.status === "voided" ? ok(parsed.data) : parsed.success
    ? err({ code: "INVALID_PAYMENT", message: "Invalid voided payment" }) : parsed;
}

export function parseRejectionReason(value: string | null): Result<RejectionReason | null, PaymentError> {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") return ok(null);
  return trimmed.length > maxRejectionReasonLength ? err({ code: "INVALID_PAYMENT", message: "Rejection reason is too long" }) : ok(trimmed as RejectionReason);
}

export function rejectPayment(existing: Payment, rejection: Rejection): Result<RejectedPayment, PaymentError> {
  if (existing.status === "rejected") return ok(existing);
  if (existing.status !== "reported") return err({ code: "PAYMENT_CONFLICT", message: "Only a reported payment can be rejected" });
  const parsed = parsePayment({ id: existing.id, orderId: existing.orderId, status: "rejected", currency: existing.currency, amount: null, method: null,
    data: { report: reportOf(existing.data), ...rejection } });
  return parsed.success && parsed.data.status === "rejected" ? ok(parsed.data) : parsed.success
    ? err({ code: "INVALID_PAYMENT", message: "Invalid rejected payment" }) : parsed;
}
