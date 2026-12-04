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
  issuer: Readonly<{ taxId: TaxId; legalName: string; establishmentCode: EstablishmentCode }>;
  buyer: ReceiptBuyer; lines: readonly ReceiptLine[]; totals: ReceiptTotals; currency: Currency; payment: "cash";
}>;

export type ProviderRecord = Readonly<{ filename: string; hash: string; qr: string; amountInWords: string | null;
  files: Readonly<{ pdf: string | null; xml: string | null; cdr: string | null }> }>;

/** What the tax authority last said about an issued receipt. The code and the text are the provider's own, kept only for display and audit: nothing branches on them. */
export type TaxAuthorityAnswer = Readonly<{ kind: "pending" | "accepted" | "voided"; code: string | null; description: string }>;

export type AmountsCheck = "matches" | "tax_adjusted" | "total_differs";
export type RejectionReason = "provider_rejected" | "duplicate_number" | "tax_authority_rejected" | "not_registered";

type ReceiptBase = Readonly<{ id: ReceiptId; companyId: CompanyId; orderId: OrderId; receiptKind: ReceiptKind; series: Series; number: ReceiptNumber;
  requestedAt: Date; totals: ReceiptTotals; amountsCheck: AmountsCheck | null; nextCheckAt: Date | null }>;
export type PendingReceipt = ReceiptBase & Readonly<{ status: "pending" }>;
export type UnconfirmedReceipt = ReceiptBase & Readonly<{ status: "unconfirmed"; unconfirmedAt: Date }>;
export type IssuedReceipt = ReceiptBase & Readonly<{ status: "issued"; issuedAt: Date; provider: ProviderRecord; taxAuthority: TaxAuthorityAnswer; xmlStoredAt: Date | null }>;
export type RejectedReceipt = ReceiptBase & Readonly<{ status: "rejected"; rejectedAt: Date; reason: RejectionReason; providerMessage: string | null; provider: ProviderRecord | null }>;
export type Receipt = PendingReceipt | UnconfirmedReceipt | IssuedReceipt | RejectedReceipt;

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
  pendingRecoveryMs: number;
  unconfirmedFastEveryMs: number; unconfirmedFastForMs: number; unconfirmedSlowEveryMs: number; unconfirmedUntilMs: number;
  taxAuthorityFirstMs: number; taxAuthorityEveryMs: number; taxAuthorityUntilMs: number;
  xmlFastEveryMs: number; xmlFastForMs: number; xmlSlowEveryMs: number; xmlUntilMs: number;
}>;
export const defaultCadence: Cadence = {
  pendingRecoveryMs: minute,
  unconfirmedFastEveryMs: 5 * minute, unconfirmedFastForMs: hour, unconfirmedSlowEveryMs: hour, unconfirmedUntilMs: 24 * hour,
  taxAuthorityFirstMs: 10 * minute, taxAuthorityEveryMs: hour, taxAuthorityUntilMs: 72 * hour,
  xmlFastEveryMs: 5 * minute, xmlFastForMs: hour, xmlSlowEveryMs: hour, xmlUntilMs: 72 * hour,
};

export function isLive(receipt: Receipt): boolean {
  return receipt.status !== "rejected";
}

export function lockFor(receipt: Receipt): OrderLockStatus | null {
  if (receipt.status === "rejected") return null;
  return { status: receipt.status === "issued" ? "issued" : "in_doubt" };
}

/** True when moving from `before` to `after` changes the order lock, so the write needs the order row. */
export function changesLock(before: Receipt, after: Receipt): boolean {
  return lockFor(before)?.status !== lockFor(after)?.status;
}

function after(base: Date, ms: number): Date {
  return new Date(base.getTime() + ms);
}

/** Retry rule shared by the unconfirmed lookup and the XML fetch: `fastEvery` until `fastFor`, then `slowEvery`, `null` past `until`. */
function retryAt(since: Date, now: Date, fastEvery: number, fastFor: number, slowEvery: number, until: number): Date | null {
  const next = after(now, now.getTime() - since.getTime() < fastFor ? fastEvery : slowEvery);
  return next.getTime() - since.getTime() > until ? null : next;
}

function earliest(dates: readonly (Date | null)[]): Date | null {
  return dates.reduce<Date | null>((best, date) => date !== null && (best === null || date < best) ? date : best, null);
}

export function nextCheckAt(receipt: Receipt, now: Date, cadence: Cadence = defaultCadence): Date | null {
  switch (receipt.status) {
    case "pending": return after(receipt.requestedAt, cadence.pendingRecoveryMs);
    case "rejected": return null;
    case "unconfirmed": return retryAt(receipt.requestedAt, now, cadence.unconfirmedFastEveryMs, cadence.unconfirmedFastForMs, cadence.unconfirmedSlowEveryMs, cadence.unconfirmedUntilMs);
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

export function startReceipt(input: NewReceipt, requestedAt: Date, cadence: Cadence = defaultCadence): ReceiptTransition {
  const receipt: PendingReceipt = { ...input, status: "pending", requestedAt, amountsCheck: null, nextCheckAt: after(requestedAt, cadence.pendingRecoveryMs) };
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
  const { id, companyId, orderId, receiptKind, series, number, requestedAt, totals, amountsCheck } = receipt;
  return { id, companyId, orderId, receiptKind, series, number, requestedAt, totals, amountsCheck, nextCheckAt: null };
}

function withNextCheck<R extends Receipt>(receipt: R, now: Date, cadence: Cadence): R {
  return { ...receipt, nextCheckAt: nextCheckAt(receipt, now, cadence) };
}

/** pending or unconfirmed becomes issued: the provider answered a success, or a lookup found the document. */
export function issue(receipt: Receipt, input: Readonly<{ provider: ProviderRecord; taxAuthority: TaxAuthorityAnswer }>, now: Date, cadence: Cadence = defaultCadence): Result<ReceiptTransition, ReceiptTransitionError> {
  if (receipt.status !== "pending" && receipt.status !== "unconfirmed") return invalid(`A ${receipt.status} receipt cannot be issued`);
  const issued: IssuedReceipt = { ...baseOf(receipt), status: "issued", issuedAt: now, provider: input.provider, taxAuthority: input.taxAuthority, xmlStoredAt: null };
  return transition(withNextCheck(issued, now, cadence));
}

/** pending or unconfirmed becomes rejected, or an issued receipt that the tax authority rejected (`tax_authority_rejected`, which keeps the provider record). */
export function reject(receipt: Receipt, input: Readonly<{ reason: RejectionReason; providerMessage: string | null; provider?: ProviderRecord | null }>, now: Date): Result<ReceiptTransition, ReceiptTransitionError> {
  if (receipt.status === "rejected") return invalid("A rejected receipt accepts no transition");
  if (receipt.status === "issued" && (input.reason !== "tax_authority_rejected" || receipt.taxAuthority.kind !== "pending")) return invalid("Only an issued receipt with the tax authority pending can be rejected by it");
  const provider = input.provider ?? (receipt.status === "issued" ? receipt.provider : null);
  return transition({ ...baseOf(receipt), status: "rejected", rejectedAt: now, reason: input.reason, providerMessage: input.providerMessage, provider });
}

/** pending becomes unconfirmed: the answer was lost (`unknown`) or the recovery check found it stuck. A number mismatch stops the checks. */
export function markUnconfirmed(receipt: Receipt, now: Date, options: Readonly<{ numberMismatch?: boolean }> = {}, cadence: Cadence = defaultCadence): Result<ReceiptTransition, ReceiptTransitionError> {
  if (receipt.status !== "pending") return invalid(`A ${receipt.status} receipt cannot become unconfirmed`);
  const unconfirmed: UnconfirmedReceipt = { ...baseOf(receipt), status: "unconfirmed", unconfirmedAt: now };
  return transition(options.numberMismatch === true ? unconfirmed : withNextCheck(unconfirmed, now, cadence));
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

/** A `pending` receipt older than the recovery window is treated as unconfirmed by the check. */
export function isStuckPending(receipt: Receipt, now: Date, cadence: Cadence = defaultCadence): boolean {
  return receipt.status === "pending" && now.getTime() - receipt.requestedAt.getTime() >= cadence.pendingRecoveryMs;
}
