import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { currencies, isCurrency, type Money } from "@shared/money";
import { walletProviderSchema } from "@shared/wallet-providers";
import { parsePayment, type Payment, type PaymentMethodSnapshot, type ReportData, type WalletPaymentId } from "@core/src/features/orders/domain/payment";

export class InvalidStoredPaymentError extends Error {}

/** The columns of a stored payment that the mapping reads (a Prisma `Payment` row satisfies it). */
export type PaymentRow = Readonly<{
  id: string; orderId: string; status: string; amount: Readonly<{ toNumber: () => number }> | null; currency: string;
  method: string | null; walletProvider: string | null; deductStockIfPartial: boolean;
  paymentMethodId: string | null; paymentMethodName: string | null; data: unknown;
}>;

const dateText = z.iso.datetime();
const moneyData = z.strictObject({ amount: z.string().regex(/^\d{1,13}\.\d{2}$/), currency: z.enum(currencies) });
const captureData = z.strictObject({ contentHash: z.string().min(1), operationNumber: z.string().nullable(), amount: moneyData.nullable(), paidAt: dateText.nullable() });
const reportData = z.strictObject({ receiptImageId: z.uuid(), reportedAt: dateText, capture: captureData.optional() });
const amountMismatchData = z.strictObject({ provider: walletProviderSchema,
  amount: moneyData,
  code: z.string().regex(/^[A-Za-z0-9]{1,12}$/).nullable(), occurredAt: dateText });
const reportedData = reportData.extend({ amountMismatch: amountMismatchData.optional() });
const walletPaymentData = z.strictObject({ id: z.uuid(), code: z.string().nullable(), occurredAt: dateText });
const copiedText = z.string().min(1).max(80);
/** The text data a confirmed payment copied from its method; the id and the name live in their own columns. */
const copiedMethodData = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("digital_wallet"), provider: copiedText, holder: copiedText }),
  z.strictObject({ kind: z.literal("bank_transfer"), bank: copiedText, holder: copiedText, accountNumber: copiedText, cci: copiedText.nullable() }),
  z.strictObject({ kind: z.literal("cash") }),
  z.strictObject({ kind: z.literal("card") }),
]);
const confirmationData = z.strictObject({ confirmedAt: dateText, paymentMethod: copiedMethodData.optional(),
  confirmedBy: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("seller"), userId: z.string().min(1) }), z.strictObject({ kind: z.literal("system") }), z.strictObject({ kind: z.literal("legacy") })]),
  walletPayment: walletPaymentData.optional(),
  evidence: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("manual") }), z.strictObject({ kind: z.literal("buyer_report"), report: reportData })]) });
const rejectedData = z.strictObject({ report: reportData, rejectedAt: dateText, rejectedBy: z.string().min(1), reason: z.string().min(1).max(200).nullable() });
const voidedData = confirmationData.extend({ voidedAt: dateText, voidedBy: z.string().min(1) });

const moneyJson = (money: Money) => ({ amount: money.amount.toFixed(2), currency: money.currency });
const moneyFromData = (money: z.infer<typeof moneyData>) => ({ amount: Number(money.amount), currency: money.currency });

function reportFromData(data: z.infer<typeof reportData>) {
  const capture = data.capture;
  return { receiptImageId: data.receiptImageId, reportedAt: new Date(data.reportedAt),
    ...(capture ? { capture: { contentHash: capture.contentHash, operationNumber: capture.operationNumber, amount: capture.amount && moneyFromData(capture.amount),
      paidAt: capture.paidAt === null ? null : new Date(capture.paidAt) } } : {}) };
}

function reportJson(report: ReportData): Prisma.InputJsonObject {
  const capture = report.capture;
  return { receiptImageId: report.receiptImageId, reportedAt: report.reportedAt.toISOString(),
    ...(capture ? { capture: { contentHash: capture.contentHash, operationNumber: capture.operationNumber, amount: capture.amount && moneyJson(capture.amount),
      paidAt: capture.paidAt?.toISOString() ?? null } } : {}) };
}

/** The text data a payment copies from its method, without id and name (those are columns). */
function copiedMethodJson(method: PaymentMethodSnapshot): Prisma.InputJsonObject {
  switch (method.kind) {
    case "digital_wallet": return { kind: method.kind, provider: method.provider, holder: method.holder };
    case "bank_transfer": return { kind: method.kind, bank: method.bank, holder: method.holder, accountNumber: method.accountNumber, cci: method.cci };
    case "cash":
    case "card": return { kind: method.kind };
  }
}

/** The stored payment of a row, or an `InvalidStoredPaymentError` when the row breaks an invariant of its status. */
export function paymentFromRow(row: PaymentRow): Payment {
  return mapPaymentUnsafe(row);
}

/** The two columns that carry the method of a confirmed or voided payment; both null otherwise. */
export function paymentMethodColumns(payment: Payment): Readonly<{ paymentMethodId: string | null; paymentMethodName: string | null }> {
  return payment.status === "confirmed" || payment.status === "voided"
    ? { paymentMethodId: payment.paymentMethod?.id ?? null, paymentMethodName: payment.paymentMethod?.name ?? null }
    : { paymentMethodId: null, paymentMethodName: null };
}

function mapPaymentUnsafe(row: PaymentRow): Payment {
  if (!isCurrency(row.currency)) throw new InvalidStoredPaymentError("Invalid stored payment currency");
  let candidate: unknown;
  if (row.status === "reported") {
    const parsed = reportedData.safeParse(row.data);
    if (!parsed.success || row.amount !== null || row.method !== null) throw new InvalidStoredPaymentError("Invalid stored payment report");
    const notice = parsed.data.amountMismatch;
    candidate = { id: row.id, orderId: row.orderId, status: row.status, currency: row.currency,
      amount: null, method: null, data: { ...reportFromData(parsed.data),
        ...(notice ? { amountMismatch: { provider: notice.provider, amount: moneyFromData(notice.amount),
          code: notice.code, occurredAt: new Date(notice.occurredAt) } } : {}) } };
  } else if (row.status === "rejected") {
    const parsed = rejectedData.safeParse(row.data);
    if (!parsed.success || row.amount !== null || row.method !== null) throw new InvalidStoredPaymentError("Invalid stored payment rejection");
    candidate = { id: row.id, orderId: row.orderId, status: row.status, currency: row.currency, amount: null, method: null,
      data: { report: reportFromData(parsed.data.report),
        rejectedAt: new Date(parsed.data.rejectedAt), rejectedBy: parsed.data.rejectedBy, reason: parsed.data.reason } };
  } else if (row.status === "confirmed" || row.status === "voided") {
    const parsed = (row.status === "confirmed" ? confirmationData : voidedData).safeParse(row.data);
    if (!parsed.success || row.amount === null || (row.method !== "digital_wallet" && row.method !== "bank_transfer" && row.method !== "cash" && row.method !== "card"))
      throw new InvalidStoredPaymentError("Invalid stored payment confirmation");
    // The id, the copied name and the copied text data are all present or all absent.
    const copied = [row.paymentMethodId !== null, row.paymentMethodName !== null, parsed.data.paymentMethod !== undefined];
    if (copied.some(Boolean) && !copied.every(Boolean)) throw new InvalidStoredPaymentError("Invalid stored payment method copy");
    const voided = row.status === "voided" ? voidedData.safeParse(row.data) : null;
    if (voided && !voided.success) throw new InvalidStoredPaymentError("Invalid stored payment void");
    const evidence = parsed.data.evidence.kind === "manual" ? parsed.data.evidence : { kind: "buyer_report", report: reportFromData(parsed.data.evidence.report) };
    candidate = { id: row.id, orderId: row.orderId, status: row.status,
      amount: { amount: row.amount.toNumber(), currency: row.currency }, method: row.method,
      ...(row.walletProvider === null ? {} : { walletProvider: row.walletProvider }),
      ...(parsed.data.paymentMethod && row.paymentMethodId !== null && row.paymentMethodName !== null
        ? { paymentMethod: { id: row.paymentMethodId, name: row.paymentMethodName, ...parsed.data.paymentMethod } } : {}),
      deductStockIfPartial: row.deductStockIfPartial,
      data: { confirmedAt: new Date(parsed.data.confirmedAt), confirmedBy: parsed.data.confirmedBy, evidence,
        ...(parsed.data.walletPayment ? { walletPayment: { id: parsed.data.walletPayment.id as WalletPaymentId, code: parsed.data.walletPayment.code,
          occurredAt: new Date(parsed.data.walletPayment.occurredAt) } } : {}),
        ...(voided?.success ? { voidedAt: new Date(voided.data.voidedAt), voidedBy: voided.data.voidedBy } : {}) } };
  } else throw new InvalidStoredPaymentError("Invalid stored payment status");
  const payment = parsePayment(candidate);
  if (!payment.success) throw new InvalidStoredPaymentError("Invalid stored payment");
  return payment.data;
}



export function paymentDataJson(payment: Payment): Prisma.InputJsonObject {
  if (payment.status === "reported") {
    const notice = payment.data.amountMismatch;
    return { ...reportJson(payment.data),
      ...(notice ? { amountMismatch: { provider: notice.provider, amount: moneyJson(notice.amount),
        code: notice.code, occurredAt: notice.occurredAt.toISOString() } } : {}) };
  }
  if (payment.status === "rejected") return { report: reportJson(payment.data.report),
    rejectedAt: payment.data.rejectedAt.toISOString(), rejectedBy: payment.data.rejectedBy, reason: payment.data.reason };
  const evidence: Prisma.InputJsonObject = payment.data.evidence.kind === "manual" ? { kind: "manual" } :
    { kind: "buyer_report", report: reportJson(payment.data.evidence.report) };
  return { confirmedAt: payment.data.confirmedAt.toISOString(), confirmedBy: payment.data.confirmedBy,
    ...(payment.paymentMethod ? { paymentMethod: copiedMethodJson(payment.paymentMethod) } : {}),
    ...(payment.data.walletPayment ? { walletPayment: { id: payment.data.walletPayment.id, code: payment.data.walletPayment.code,
      occurredAt: payment.data.walletPayment.occurredAt.toISOString() } } : {}),
    evidence, ...(payment.status === "voided" ? { voidedAt: payment.data.voidedAt.toISOString(), voidedBy: payment.data.voidedBy } : {}) };
}
