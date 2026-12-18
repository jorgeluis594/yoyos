import { err, ok } from "@shared/functional";
import type { Currency, Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";

export type ReceiptId = string & { readonly __brand: "ReceiptId" };
/** The two kinds of receipt: «consumer» goes to a person (the buyer may stay anonymous below the country's limit), «business» to a business with a tax id. A country module maps them to its own documents. */
export type ReceiptKind = "consumer" | "business";
export const receiptKinds: readonly ReceiptKind[] = ["consumer", "business"];
export type Series = string & { readonly __brand: "Series" };
export type ReceiptNumber = number & { readonly __brand: "ReceiptNumber" };
export type TaxId = string & { readonly __brand: "TaxId" };
export type EstablishmentCode = string & { readonly __brand: "EstablishmentCode" };
export type DistrictCode = string & { readonly __brand: "DistrictCode" };
/** The identity document of a person: the same values orders use for a delivery recipient. */
export type BuyerDocumentType = "national_id" | "foreign_id" | "passport";
export const buyerDocumentTypes: readonly BuyerDocumentType[] = ["national_id", "foreign_id", "passport"];

/** The domain only knows a receipt number is a positive integer; the country's rules bound it. */
export function parseReceiptNumber(value: number): Result<ReceiptNumber, { code: "INVALID_NUMBER"; message: string }> {
  return Number.isSafeInteger(value) && value >= 1 ? ok(value as ReceiptNumber) : err({ code: "INVALID_NUMBER", message: "Invalid receipt number" });
}

export type ReceiptBuyer =
  | Readonly<{ kind: "anonymous" }>
  | Readonly<{ kind: "person"; document: Readonly<{ type: BuyerDocumentType; number: string }>; name: string }>
  | Readonly<{ kind: "business"; taxId: TaxId; legalName: string; address: string | null }>;

export type ReceiptLine = Readonly<{ description: string; unit: "product" | "service"; quantity: number; unitPrice: Money; total: Money; base: Money; tax: Money; code: string | null }>;
export type ReceiptTotals = Readonly<{ taxable: Money; tax: Money; total: Money }>;

/** The frozen snapshot of what is sent. The issuer is what the receipt was issued with; later profile changes do not alter it. */
export type ReceiptDocument = Readonly<{
  receiptKind: ReceiptKind; series: Series; number: ReceiptNumber; issuedOn: string;
  issuer: Readonly<{ taxId: TaxId; legalName: string; tradeName: string | null; address: string; establishmentCode: EstablishmentCode }>;
  buyer: ReceiptBuyer; lines: readonly ReceiptLine[]; totals: ReceiptTotals; currency: Currency; payment: "cash";
}>;

export type ProviderRecord = Readonly<{ filename: string; hash: string; qr: string; amountInWords: string | null;
  files: Readonly<{ pdf: string | null; xml: string | null; cdr: string | null }> }>;

/** What the tax authority last said about an issued receipt. The code and the text are the provider's own, kept only for display and audit: nothing branches on them. */
export type TaxAuthorityAnswer = Readonly<{ kind: "pending" | "accepted" | "voided"; code: string | null; description: string }>;

export type AmountsCheck = "matches" | "tax_adjusted" | "total_differs";
export type RejectionReason = "provider_rejected" | "duplicate_number" | "tax_authority_rejected" | "not_registered";

/** Which PDF prints: drawn by Yoyos, or the provider's link (documents issued before this change). */
export type PdfSource = "own" | "provider";
export const pdfSources: readonly PdfSource[] = ["own", "provider"];

type ReceiptBase = Readonly<{ id: ReceiptId; companyId: CompanyId; orderId: OrderId; receiptKind: ReceiptKind; series: Series; number: ReceiptNumber;
  requestedAt: Date; totals: ReceiptTotals; amountsCheck: AmountsCheck | null; nextCheckAt: Date | null; lastSentAt: Date | null; overdueLoggedAt: Date | null; pdfSource: PdfSource }>;
/** Stored in Yoyos and not yet at the provider (or certainly not received by it). The row is the outbox of the background send. */
export type QueuedReceipt = ReceiptBase & Readonly<{ status: "queued" }>;
export type UnconfirmedReceipt = ReceiptBase & Readonly<{ status: "unconfirmed"; unconfirmedAt: Date }>;
export type IssuedReceipt = ReceiptBase & Readonly<{ status: "issued"; issuedAt: Date; provider: ProviderRecord; taxAuthority: TaxAuthorityAnswer; xmlStoredAt: Date | null }>;
export type RejectedReceipt = ReceiptBase & Readonly<{ status: "rejected"; rejectedAt: Date; issuedAt: Date | null; reason: RejectionReason; providerMessage: string | null; provider: ProviderRecord | null }>;
export type Receipt = QueuedReceipt | UnconfirmedReceipt | IssuedReceipt | RejectedReceipt;

export type OrderLockStatus = Readonly<{ status: "issued" | "in_doubt" }>;
export type ReceiptTransitionError = Readonly<{ code: "INVALID_TRANSITION"; message: string }>;
/** The next receipt and the order lock to write: `null` releases the order. */
export type ReceiptTransition = Readonly<{ receipt: Receipt; lock: OrderLockStatus | null }>;

/** documentIdOf("B001", 124) = "B001-124": the id the provider answers in data.numero and the XML carries in cbc:ID. */
export function documentIdOf(series: Series, number: ReceiptNumber): string {
  return `${series}-${number}`;
}

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;

/** Every interval of the check schedule; the environment can override the defaults. */
export type Cadence = Readonly<{
  deliveryFastEveryMs: number; deliveryFastForMs: number; deliverySlowEveryMs: number;     // queued and unconfirmed: no end
  taxAuthorityFirstMs: number; taxAuthorityEveryMs: number; taxAuthorityUntilMs: number;
  xmlFastEveryMs: number; xmlFastForMs: number; xmlSlowEveryMs: number; xmlUntilMs: number;
}>;
export const defaultCadence: Cadence = {
  deliveryFastEveryMs: 5 * minute, deliveryFastForMs: 24 * hour, deliverySlowEveryMs: hour,
  taxAuthorityFirstMs: 10 * minute, taxAuthorityEveryMs: hour, taxAuthorityUntilMs: 72 * hour,
  xmlFastEveryMs: 5 * minute, xmlFastForMs: hour, xmlSlowEveryMs: hour, xmlUntilMs: 72 * hour,
};

export function isLive(receipt: Receipt): boolean {
  return receipt.status !== "rejected";
}

/** `in_doubt` for queued and unconfirmed, `issued` for issued, none for rejected. */
export function lockFor(receipt: Receipt): OrderLockStatus | null {
  if (receipt.status === "rejected") return null;
  return { status: receipt.status === "issued" ? "issued" : "in_doubt" };
}

/** True when the receipt has no verdict yet and `now − requestedAt` reached the threshold: the card warns the seller. */
export function isOverdue(receipt: Receipt, now: Date, overdueAfterMs: number): boolean {
  return (receipt.status === "queued" || receipt.status === "unconfirmed") && now.getTime() - receipt.requestedAt.getTime() >= overdueAfterMs;
}

/** True when moving from `before` to `after` changes the order lock, so the write needs the order row. */
export function changesLock(before: Receipt, after: Receipt): boolean {
  return lockFor(before)?.status !== lockFor(after)?.status;
}

function after(base: Date, ms: number): Date {
  return new Date(base.getTime() + ms);
}

/** Retry rule shared by the delivery and the XML fetch: `fastEvery` until `fastFor`, then `slowEvery`, `null` past `until` (no `until`: never). */
function retryAt(since: Date, now: Date, fastEvery: number, fastFor: number, slowEvery: number, until: number = Number.POSITIVE_INFINITY): Date | null {
  const next = after(now, now.getTime() - since.getTime() < fastFor ? fastEvery : slowEvery);
  return next.getTime() - since.getTime() > until ? null : next;
}

function earliest(dates: readonly (Date | null)[]): Date | null {
  return dates.reduce<Date | null>((best, date) => date !== null && (best === null || date < best) ? date : best, null);
}

export function nextCheckAt(receipt: Receipt, now: Date, cadence: Cadence = defaultCadence): Date | null {
  switch (receipt.status) {
    case "rejected": return null;
    // Every 5 minutes the first day, then hourly, with no end: the document is looked up (or sent) until there is a verdict.
    case "queued":
    case "unconfirmed": return retryAt(receipt.requestedAt, now, cadence.deliveryFastEveryMs, cadence.deliveryFastForMs, cadence.deliverySlowEveryMs);
    case "issued": {
      const xml = receipt.xmlStoredAt === null
        ? retryAt(receipt.issuedAt, now, cadence.xmlFastEveryMs, cadence.xmlFastForMs, cadence.xmlSlowEveryMs, cadence.xmlUntilMs) : null;
      const first = after(receipt.issuedAt, cadence.taxAuthorityFirstMs);
      const taxAuthorityNext = now < first ? first : after(now, cadence.taxAuthorityEveryMs);
      const taxAuthority = receipt.taxAuthority.kind === "pending" && taxAuthorityNext.getTime() - receipt.issuedAt.getTime() <= cadence.taxAuthorityUntilMs ? taxAuthorityNext : null;
      return earliest([xml, taxAuthority]);
    }
  }
}

export type NewReceipt = Readonly<Pick<ReceiptBase, "id" | "companyId" | "orderId" | "receiptKind" | "series" | "number" | "totals">>;

/** A new document is stored queued, due at once (the row is the outbox), never sent, and prints Yoyos's own PDF. */
export function startReceipt(input: NewReceipt, requestedAt: Date): ReceiptTransition {
  const receipt: QueuedReceipt = { ...input, status: "queued", requestedAt, amountsCheck: null, nextCheckAt: requestedAt, lastSentAt: null, overdueLoggedAt: null, pdfSource: "own" };
  return { receipt, lock: lockFor(receipt) };
}

function invalid(message: string): Result<never, ReceiptTransitionError> {
  return err({ code: "INVALID_TRANSITION", message });
}

function transition(receipt: Receipt): Result<ReceiptTransition, ReceiptTransitionError> {
  return ok({ receipt, lock: lockFor(receipt) });
}

/** The fields every status shares, so a transition never carries the previous status's fields along. */
function baseOf(receipt: Receipt): ReceiptBase {
  const { id, companyId, orderId, receiptKind, series, number, requestedAt, totals, amountsCheck, lastSentAt, overdueLoggedAt, pdfSource } = receipt;
  return { id, companyId, orderId, receiptKind, series, number, requestedAt, totals, amountsCheck, nextCheckAt: null, lastSentAt, overdueLoggedAt, pdfSource };
}

function withNextCheck<R extends Receipt>(receipt: R, now: Date, cadence: Cadence): R {
  return { ...receipt, nextCheckAt: nextCheckAt(receipt, now, cadence) };
}

/** queued or unconfirmed becomes issued: the provider answered a success, or a lookup found the document. */
export function issue(receipt: Receipt, input: Readonly<{ provider: ProviderRecord; taxAuthority: TaxAuthorityAnswer }>, now: Date, cadence: Cadence = defaultCadence): Result<ReceiptTransition, ReceiptTransitionError> {
  if (receipt.status !== "queued" && receipt.status !== "unconfirmed") return invalid(`A ${receipt.status} receipt cannot be issued`);
  const issued: IssuedReceipt = { ...baseOf(receipt), status: "issued", issuedAt: now, provider: input.provider, taxAuthority: input.taxAuthority, xmlStoredAt: null };
  return transition(withNextCheck(issued, now, cadence));
}

/** queued or unconfirmed becomes rejected, or an issued receipt that the tax authority rejected (`tax_authority_rejected`, which keeps the provider record). */
export function reject(receipt: Receipt, input: Readonly<{ reason: RejectionReason; providerMessage: string | null; provider?: ProviderRecord | null }>, now: Date): Result<ReceiptTransition, ReceiptTransitionError> {
  if (receipt.status === "rejected") return invalid("A rejected receipt accepts no transition");
  if (receipt.status === "issued" && (input.reason !== "tax_authority_rejected" || receipt.taxAuthority.kind !== "pending")) return invalid("Only an issued receipt with the tax authority pending can be rejected by it");
  const provider = input.provider ?? (receipt.status === "issued" ? receipt.provider : null);
  return transition({ ...baseOf(receipt), status: "rejected", rejectedAt: now, issuedAt: receipt.status === "issued" ? receipt.issuedAt : null, reason: input.reason, providerMessage: input.providerMessage, provider });
}

/** A tax authority answer on an issued receipt that is not a rejection: it updates its answer and reschedules. */
export function applyTaxAuthorityAnswer(receipt: Receipt, taxAuthority: TaxAuthorityAnswer, now: Date, cadence: Cadence = defaultCadence): Result<ReceiptTransition, ReceiptTransitionError> {
  if (receipt.status !== "issued") return invalid(`A ${receipt.status} receipt has no tax authority state`);
  return transition(withNextCheck({ ...receipt, taxAuthority }, now, cadence));
}

/** The signed XML was stored: records the reconciled totals and the amounts check. */
export function recordXmlStored(receipt: Receipt, input: Readonly<{ totals: ReceiptTotals; amountsCheck: AmountsCheck }>, now: Date, cadence: Cadence = defaultCadence): Result<ReceiptTransition, ReceiptTransitionError> {
  if (receipt.status !== "issued") return invalid(`A ${receipt.status} receipt has no XML`);
  return transition(withNextCheck({ ...receipt, xmlStoredAt: now, totals: input.totals, amountsCheck: input.amountsCheck }, now, cadence));
}

/** Schedules the next check after an inconclusive lookup, without changing the state. */
export function rescheduleCheck(receipt: Receipt, now: Date, cadence: Cadence = defaultCadence): Receipt {
  return withNextCheck(receipt, now, cadence);
}

/** Ends the automatic checks without changing the state: a lookup that answered another number (A1) leaves the receipt for the seller to review in the provider. */
export function stopChecks(receipt: Receipt): Receipt {
  return { ...receipt, nextCheckAt: null };
}
