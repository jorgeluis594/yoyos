import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { salesTimeZone } from "@shared/orders-date";

type Order = OrderAggregateResponse;

export type PaymentFormat = Readonly<{ amount: (money: Order["total"]) => string; date: (iso: string) => string }>;

export function paymentDate(payment: Order["payments"][number]): string {
  return payment.status === "reported" ? payment.data.reportedAt : payment.status === "rejected" ? payment.data.rejectedAt : payment.data.confirmedAt;
}

/** When the buyer reported the payment, or null for a payment recorded by the seller. */
export function reportedAt(payment: Order["payments"][number]): string | null {
  if (payment.status === "reported") return payment.data.reportedAt;
  if (payment.status === "rejected") return payment.data.report.reportedAt;
  return payment.data.evidence.kind === "buyer_report" ? payment.data.evidence.report.reportedAt : null;
}

export const paymentRowId = (paymentId: string) => `payment-row-${paymentId}`;

export type WalletReading = Readonly<{ automatic: boolean; code: string | null; occurredAt: string }>;

/** The read payment behind a confirmed payment, and whether Yoyos confirmed it by itself or the seller did with **Es este pago**. */
export function walletReading(payment: Order["payments"][number]): WalletReading | null {
  if (payment.status !== "confirmed" || !payment.data.walletPayment) return null;
  return { automatic: payment.data.confirmedBy.kind === "system", code: payment.data.walletPayment.code, occurredAt: payment.data.walletPayment.occurredAt };
}

const locale = (language: string) => language === "pt" ? "pt-BR" : "es-PE";
const dayOf = (value: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: salesTimeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(value);

/** The time of day a payment arrived, in the zone the store sells in: «10:42». */
export function walletTime(iso: string, language: string): string {
  return new Intl.DateTimeFormat(locale(language), { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: salesTimeZone }).format(new Date(iso));
}

/** Today's payments say «hoy 10:42»; an older one says its day and time as the other dates of the card. */
export function walletWhen(iso: string, language: string, now: Date, format: Pick<PaymentFormat, "date">, today: (time: string) => string): string {
  return dayOf(new Date(iso)) === dayOf(now) ? today(walletTime(iso, language)) : format.date(iso);
}

export type AmountMismatch = NonNullable<Extract<Order["payments"][number], { status: "reported" }>["data"]["amountMismatch"]>;

/** The notice of a pending report whose name matched a read payment of another amount, or null. */
export function amountMismatchOf(payment: Order["payments"][number] | null): AmountMismatch | null {
  return payment?.status === "reported" ? payment.data.amountMismatch : null;
}

/** The notice as the card shows it: hidden once the order's current total equals the received amount, as it would contradict itself. */
export function visibleAmountMismatch(payment: Order["payments"][number] | null, total: Order["total"]): AmountMismatch | null {
  const notice = amountMismatchOf(payment);
  return notice && !(notice.amount.currency === total.currency && notice.amount.amount === total.amount) ? notice : null;
}
