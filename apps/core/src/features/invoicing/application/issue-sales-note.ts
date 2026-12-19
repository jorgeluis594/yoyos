import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { BuildLinesError } from "@core/src/features/invoicing/domain/sale-document-lines";
import type { DocumentNumber, DocumentSeries, SaleDocumentId, SaleDocumentKind, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import { canIssueSalesNote, parseCustomerName, salesNoteIssuerOf, type OrderDocumentKinds, type SaleDocumentReplay, type SalesNote, type SalesNoteIssuer, type SalesNoteRefusal, type SalesNoteSnapshot } from "@core/src/features/invoicing/domain/sales-note";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import { salesNotePreviewOf, type SalesNotePreview } from "@core/src/features/invoicing/application/sale-document-rules";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

/** `companyName` is the company's name from the session (`ReadyAccess.company.name`): the issuer when there is no fiscal profile. */
export type IssueSalesNoteInput = Readonly<{ documentId: SaleDocumentId; orderId: OrderId; customerName: unknown; companyName: string; expectedDigest: string }>;
export type IssueSalesNoteError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | SalesNoteRefusal | BuildLinesError
  | Readonly<{ code: "ORDER_NOT_FOUND" | "DOCUMENT_ID_CONFLICT"; message: string }>
  | Readonly<{ code: "INVALID_CUSTOMER"; message: string }>
  | Readonly<{ code: "ORDER_CHANGED"; message: string; preview: SalesNotePreview }>;

export type IssueSalesNoteDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** The issue transaction (lock 2000 ms, statement 3000 ms). A persistence failure is PERSISTENCE_UNAVAILABLE. */
  transaction: <T>(companyId: string, work: () => Promise<Result<T, IssueSalesNoteError>>) => Promise<Result<T, IssueSalesNoteError>>;
  findOrderForSaleDocument: (orderId: OrderId) => Promise<Result<OrderForSaleDocument | null, PersistenceUnavailable | InvalidStoredData>>; // FOR UPDATE inside a transaction
  /** One read by id: the order and kind, and the note only when it is a sales note of that order. */
  findSaleDocumentForReplay: (id: SaleDocumentId, orderId: OrderId) => Promise<Result<SaleDocumentReplay | null, PersistenceUnavailable | InvalidStoredData>>;
  findOrderDocumentKinds: (orderId: OrderId) => Promise<Result<OrderDocumentKinds, PersistenceUnavailable>>;
  /** The stored `sales_note` series without locking it: the series a refreshed preview shows when the order changed. */
  findDocumentSeries: (kind: "sales_note") => Promise<Result<DocumentSeries | null, PersistenceUnavailable>>;
  takeNextNumber: (kind: SaleDocumentKind, options?: Readonly<{ createWith?: Series }>) => Promise<Result<Readonly<{ series: Series; number: DocumentNumber }>, PersistenceUnavailable>>;
  insertSalesNote: (note: SalesNote) => Promise<Result<null, PersistenceUnavailable | Readonly<{ code: "ORDER_HAS_SALES_NOTE" | "DOCUMENT_ID_CONFLICT"; message: string }>>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  sha256Hex: (text: string) => string;
  log: InvoicingLog;
  clock: () => Date;
}>;

/** What the transaction decided: a note stored now, or the id of a note an earlier request with the same id already stored. */
type Recorded = Readonly<{ kind: "created"; note: SalesNote }> | Readonly<{ kind: "replay" }>;

/**
 * Issuing is one short transaction: under the order row lock it checks the rules, takes the number and stores the note. A nota de venta is never sent anywhere:
 * no submission, no event and no order lock.
 */
export async function issueSalesNote(input: IssueSalesNoteInput, access: SellerAccess, deps: IssueSalesNoteDeps): Promise<Result<SalesNote, IssueSalesNoteError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const started = deps.clock();
  const customer = parseCustomerName(input.customerName);
  if (!customer.success) return customer;
  const replay = await findReplay(input, deps);
  if (!replay.success || replay.data) return replay.success ? ok(replay.data as SalesNote) : replay;
  // Outside the transaction: the profile is read without any lock, and the company name comes from the session.
  const profile = await deps.findFiscalProfile(access.companyId, rules);
  if (!profile.success) return profile;
  const issuer = salesNoteIssuerOf(profile.data, input.companyName);

  const recorded = await deps.transaction(access.companyId, () => record(input, access, customer.data, issuer, rules, deps));
  if (!recorded.success) return recorded;
  if (recorded.data.kind === "replay") {
    // The first request with this id committed while this one waited for the order row: its note is the answer.
    const stored = await findReplay(input, deps);
    if (!stored.success) return stored;
    return stored.data ? ok(stored.data) : err({ code: "PERSISTENCE_UNAVAILABLE", message: "The sales note is no longer stored" });
  }
  const { note } = recorded.data;
  deps.log.info({ event: "sale_document_issued", companyId: access.companyId, orderId: input.orderId, saleDocumentId: note.id, kind: "sales_note",
    series: note.series, number: note.number, durationMs: deps.clock().getTime() - started.getTime() }, "sale_document_issued");
  return ok(note);
}

/** A sales note stored with this id for this order is the answer to a retry; any other row with that id is a conflict. */
async function findReplay(input: IssueSalesNoteInput, deps: IssueSalesNoteDeps): Promise<Result<SalesNote | null, IssueSalesNoteError>> {
  const found = await deps.findSaleDocumentForReplay(input.documentId, input.orderId);
  if (!found.success) return found;
  if (!found.data) return ok(null);
  return found.data.kind === "sales_note" && found.data.orderId === input.orderId && found.data.salesNote
    ? ok(found.data.salesNote) : err({ code: "DOCUMENT_ID_CONFLICT", message: "The document id belongs to another document" });
}

/** The transaction: under the order row lock, applies the rules, takes the number and stores the note. */
async function record(input: IssueSalesNoteInput, access: SellerAccess, customerName: string | null, issuer: SalesNoteIssuer, rules: InvoicingCountryRules, deps: IssueSalesNoteDeps): Promise<Result<Recorded, IssueSalesNoteError>> {
  const found = await deps.findOrderForSaleDocument(input.orderId);
  if (!found.success) return found;
  const order = found.data;
  if (!order) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const kinds = await deps.findOrderDocumentKinds(input.orderId);
  if (!kinds.success) return kinds;
  // The same id is a retry that raced its first request: nothing is written, the caller re-reads the stored note.
  if (kinds.data.salesNote === input.documentId) return ok({ kind: "replay" });
  const allowed = canIssueSalesNote(order, kinds.data);
  if (!allowed.success) return allowed;
  const now = deps.clock();
  const previewed = salesNotePreviewOf(order, rules.salesNote.defaultSeries, now, rules, deps.sha256Hex);
  if (!previewed.success) return previewed;
  if (previewed.data.digest !== input.expectedDigest) {
    const stored = await deps.findDocumentSeries("sales_note");
    if (!stored.success) return stored;
    return err({ code: "ORDER_CHANGED", message: "The order changed after the preview", preview: { ...previewed.data, series: stored.data?.series ?? previewed.data.series } });
  }
  const taken = await deps.takeNextNumber("sales_note", { createWith: rules.salesNote.defaultSeries });
  if (!taken.success) return taken;
  const snapshot: SalesNoteSnapshot = { series: taken.data.series, number: taken.data.number, issuedOn: previewed.data.issueDate, issuer, customerName,
    lines: previewed.data.lines, total: previewed.data.total, currency: rules.currency };
  const note: SalesNote = { id: input.documentId, companyId: access.companyId, orderId: input.orderId, kind: "sales_note", series: taken.data.series, number: taken.data.number,
    requestedAt: now, pdfSource: "own", total: previewed.data.total, snapshot };
  const inserted = await deps.insertSalesNote(note);
  if (!inserted.success) return inserted;
  return ok({ kind: "created", note });
}
