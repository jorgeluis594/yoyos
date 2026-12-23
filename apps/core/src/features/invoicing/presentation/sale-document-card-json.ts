import type { LineReductions } from "@core/src/features/invoicing/domain/sale-document";
import { z } from "zod";
import { buyerDocumentTypes, taxDocumentKinds } from "@core/src/features/invoicing/domain/sale-document";
import type { OrderSaleDocumentCard, SaleDocumentCardRow } from "@core/src/features/invoicing/application/read-order-sale-documents";
import type { TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import type { SaleDocumentPreview, SalesNotePreview } from "@core/src/features/invoicing/application/sale-document-rules";
import { saleDocumentPreviewSchema, salesNotePreviewSchema, salesNoteRowSchema, type SaleDocumentPreviewJson, type SalesNotePreviewJson } from "@core/src/features/invoicing/presentation/schemas";

const amount = z.number();
const buyerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("anonymous") }),
  z.strictObject({ kind: z.literal("person"), document: z.strictObject({ type: z.enum(buyerDocumentTypes), number: z.string() }), name: z.string() }),
  z.strictObject({ kind: z.literal("business"), taxId: z.string(), legalName: z.string(), address: z.string().nullable() }),
]);
const taxAuthorityLineSchema = z.strictObject({ kind: z.enum(["accepted", "pending", "stopped", "voided"]), description: z.string().nullable() });
const blockSchema = z.enum(["nothing_to_invoice", "cancelled"]).nullable();
const saleDocumentRowSchema = z.strictObject({
  id: z.string(), kind: z.enum(taxDocumentKinds), series: z.string(), number: z.number(), status: z.enum(["queued", "unconfirmed", "issued", "rejected"]),
  issuedAt: z.string().nullable(), buyer: buyerSchema, totals: z.strictObject({ taxable: amount, tax: amount, total: amount }),
  taxAuthority: taxAuthorityLineSchema.nullable(),
  /** `afterIssue`: the tax authority rejected a document that had been issued. `not_registered` stays for documents rejected before this change. */
  rejection: z.strictObject({ reason: z.enum(["provider_rejected", "duplicate_number", "tax_authority_rejected", "not_registered"]), providerMessage: z.string().nullable(), afterIssue: z.boolean() }).nullable(),
  /** A document without a verdict 24 hours after it was requested: the card tells the seller to write to us. */
  overdue: z.boolean(),
});
/** What the card reads. It never carries links, hash, QR, the token, the stored document, the amounts check, or the nota de venta's customer, lines and amounts. An order has at most one boleta or factura and one nota de venta. */
export const saleDocumentCardSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unavailable") }),
  // A boleta or factura exists: nothing more can be issued. Its row carries the document and its submission state; a nota de venta, when there is one, shows after it.
  z.strictObject({ kind: z.literal("tax_document"), taxDocument: saleDocumentRowSchema, salesNote: salesNoteRowSchema.nullable() }),
  // No boleta or factura: one can still be issued (when the profile is complete), and a nota de venta when there is none.
  z.strictObject({ kind: z.literal("open"), profileComplete: z.boolean(), salesNote: salesNoteRowSchema.nullable(), blocking: blockSchema }),
]);
export type SaleDocumentCardJson = z.infer<typeof saleDocumentCardSchema>;
export type TaxBuyerJson = z.infer<typeof buyerSchema>;

function taxAuthorityLineOf(row: SaleDocumentCardRow): z.infer<typeof taxAuthorityLineSchema> | null {
  if (row.status !== "issued" || !row.taxAuthority) return null;
  switch (row.taxAuthority.kind) {
    case "accepted": return { kind: "accepted", description: row.taxAuthority.description || null };
    case "voided": return { kind: "voided", description: row.taxAuthority.description || null };
    case "pending": return { kind: row.nextCheckAt === null ? "stopped" : "pending", description: row.taxAuthority.description || null };
  }
}

/** Only the id and number leave: the row carries no customer, lines or amounts even when a caller passes more. */
const salesNoteRowOf = (note: OrderSaleDocumentCard extends infer C ? C extends { salesNote: infer N } ? N : never : never) => note && { id: note.id, series: note.series, number: note.number };

export function toSaleDocumentCardJson(card: OrderSaleDocumentCard): SaleDocumentCardJson {
  if (card.kind === "unavailable") return saleDocumentCardSchema.parse(card);
  if (card.kind === "open") return saleDocumentCardSchema.parse({ kind: "open", profileComplete: card.profileComplete, salesNote: salesNoteRowOf(card.salesNote), blocking: card.blocking });
  const { taxDocument: row } = card;
  return saleDocumentCardSchema.parse({
    kind: "tax_document",
    taxDocument: { id: row.id, kind: row.kind, series: row.series, number: row.number, status: row.status, issuedAt: row.issuedAt?.toISOString() ?? null, buyer: row.buyer,
      totals: { taxable: row.totals.taxable.amount, tax: row.totals.tax.amount, total: row.totals.total.amount }, taxAuthority: taxAuthorityLineOf(row), rejection: row.rejection,
      overdue: card.overdue },
    salesNote: salesNoteRowOf(card.salesNote),
  });
}

const reductionsJson = (line: LineReductions) => ({
  ...line.productDiscount ? { productDiscount: line.productDiscount.amount } : {}, ...line.orderDiscountShare ? { orderDiscountShare: line.orderDiscountShare.amount } : {},
});

export function toPreviewJson(preview: SaleDocumentPreview): SaleDocumentPreviewJson {
  return saleDocumentPreviewSchema.parse({
    kind: preview.kind, series: preview.series, issueDate: preview.issueDate, digest: preview.digest, buyerRequiredAbove: preview.buyerRequiredAbove.amount,
    lines: preview.lines.map((line) => ({ description: line.description, unit: line.unit, quantity: line.quantity, unitPrice: line.unitPrice.amount, total: line.total.amount, base: line.base.amount, tax: line.tax.amount, ...reductionsJson(line) })),
    totals: { taxable: preview.totals.taxable.amount, tax: preview.totals.tax.amount, total: preview.totals.total.amount },
  });
}

export function toSalesNotePreviewJson(preview: SalesNotePreview): SalesNotePreviewJson {
  return salesNotePreviewSchema.parse({ series: preview.series, issueDate: preview.issueDate, total: preview.total.amount, digest: preview.digest,
    lines: preview.lines.map((line) => ({ description: line.description, quantity: line.quantity, unitPrice: line.unitPrice.amount, total: line.total.amount, ...reductionsJson(line) })) });
}

/** HTTP status of each refusal of the tax document routes (section 8). */
export const saleDocumentErrorStatus: Readonly<Record<string, number>> = {
  INVALID_BUYER: 400, INVALID_CUSTOMER: 400, INVALID_REQUEST: 400,
  ORDER_NOT_FOUND: 404, SALE_DOCUMENT_NOT_FOUND: 404, INVOICING_UNAVAILABLE: 404,
  ORDER_CHANGED: 409, ORDER_HAS_TAX_DOCUMENT: 409, ORDER_HAS_SALES_NOTE: 409, ORDER_CANCELLED: 409, DOCUMENT_ID_CONFLICT: 409, NOTHING_TO_INVOICE: 409, PROFILE_INCOMPLETE: 409,
  CHECK_IN_PROGRESS: 409, NOTHING_TO_CHECK: 409,
  TOKEN_REFUSED: 422,
  CHECK_INCONCLUSIVE: 503, FILE_UNAVAILABLE: 503, PDF_RENDER_FAILED: 503, PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 503, INVOICING_MISCONFIGURED: 503,
};

/** The card row of a document just stored by the issue: the same fields the card read gets from its one row. */
export function cardRowOf(stored: TaxSubmissionWithDocument): SaleDocumentCardRow {
  const { submission, document } = stored;
  return {
    id: submission.saleDocumentId, kind: submission.document.kind, series: submission.document.series, number: submission.document.number, status: submission.status, requestedAt: submission.document.requestedAt,
    issuedAt: submission.status === "issued" || submission.status === "rejected" ? submission.issuedAt : null, totals: submission.document.totals, taxAuthority: submission.status === "issued" ? submission.taxAuthority : null, nextCheckAt: submission.nextCheckAt,
    rejection: submission.status === "rejected" ? { reason: submission.reason, providerMessage: submission.providerMessage, afterIssue: submission.issuedAt !== null } : null, buyer: document.buyer,
  };
}
