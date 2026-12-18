import { z } from "zod";
import { buyerDocumentTypes, receiptKinds } from "@core/src/features/invoicing/domain/receipt";
import type { ReceiptPreview } from "@core/src/features/invoicing/application/receipt-rules";
import type { OrderReceiptCard, ReceiptCardRow } from "@core/src/features/invoicing/application/read-order-receipt";
import type { ReceiptWithDocument } from "@core/src/features/invoicing/application/receipt-store";
import { receiptPreviewSchema, type ReceiptPreviewJson } from "@core/src/features/invoicing/presentation/schemas";

const amount = z.number();
const buyerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("anonymous") }),
  z.strictObject({ kind: z.literal("person"), document: z.strictObject({ type: z.enum(buyerDocumentTypes), number: z.string() }), name: z.string() }),
  z.strictObject({ kind: z.literal("business"), taxId: z.string(), legalName: z.string(), address: z.string().nullable() }),
]);
const taxAuthorityLineSchema = z.strictObject({ kind: z.enum(["accepted", "pending", "stopped", "voided"]), description: z.string().nullable() });
const blockSchema = z.enum(["nothing_to_invoice", "cancelled"]).nullable();
const receiptRowSchema = z.strictObject({
  id: z.string(), receiptKind: z.enum(receiptKinds), series: z.string(), number: z.number(), status: z.enum(["queued", "unconfirmed", "issued", "rejected"]),
  issuedAt: z.string().nullable(), buyer: buyerSchema, totals: z.strictObject({ taxable: amount, tax: amount, total: amount }),
  taxAuthority: taxAuthorityLineSchema.nullable(),
  /** `afterIssue`: the tax authority rejected a document that had been issued. `not_registered` stays for documents rejected before this change. */
  rejection: z.strictObject({ reason: z.enum(["provider_rejected", "duplicate_number", "tax_authority_rejected", "not_registered"]), providerMessage: z.string().nullable(), afterIssue: z.boolean() }).nullable(),
  /** A document without a verdict 24 hours after it was requested: the card tells the seller to write to us. */
  overdue: z.boolean(),
});
/** What the card reads. It never carries links, hash, QR, the token, the stored document or the amounts check. An order has one document: once it exists, nothing is issued again. */
export const receiptCardSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unavailable") }),
  z.strictObject({ kind: z.literal("no_profile") }),
  z.strictObject({ kind: z.literal("none"), blocking: blockSchema }),
  z.strictObject({ kind: z.literal("receipt"), receipt: receiptRowSchema }),
]);
export type ReceiptCardJson = z.infer<typeof receiptCardSchema>;
export type ReceiptBuyerJson = z.infer<typeof buyerSchema>;

function taxAuthorityLineOf(row: ReceiptCardRow): z.infer<typeof taxAuthorityLineSchema> | null {
  if (row.status !== "issued" || !row.taxAuthority) return null;
  switch (row.taxAuthority.kind) {
    case "accepted": return { kind: "accepted", description: row.taxAuthority.description || null };
    case "voided": return { kind: "voided", description: row.taxAuthority.description || null };
    case "pending": return { kind: row.nextCheckAt === null ? "stopped" : "pending", description: row.taxAuthority.description || null };
  }
}

export function toReceiptCardJson(card: OrderReceiptCard): ReceiptCardJson {
  if (card.kind !== "receipt") return receiptCardSchema.parse(card);
  const { receipt: row } = card;
  return receiptCardSchema.parse({
    kind: "receipt",
    receipt: { id: row.id, receiptKind: row.receiptKind, series: row.series, number: row.number, status: row.status, issuedAt: row.issuedAt?.toISOString() ?? null, buyer: row.buyer,
      totals: { taxable: row.totals.taxable.amount, tax: row.totals.tax.amount, total: row.totals.total.amount }, taxAuthority: taxAuthorityLineOf(row), rejection: row.rejection,
      overdue: card.overdue },
  });
}

export function toPreviewJson(preview: ReceiptPreview): ReceiptPreviewJson {
  return receiptPreviewSchema.parse({
    receiptKind: preview.receiptKind, series: preview.series, issueDate: preview.issueDate, digest: preview.digest, buyerRequiredAbove: preview.buyerRequiredAbove.amount,
    lines: preview.lines.map((line) => ({ description: line.description, unit: line.unit, quantity: line.quantity, unitPrice: line.unitPrice.amount, total: line.total.amount, base: line.base.amount, tax: line.tax.amount })),
    totals: { taxable: preview.totals.taxable.amount, tax: preview.totals.tax.amount, total: preview.totals.total.amount },
  });
}

/** HTTP status of each refusal of the receipt routes (section 8). */
export const receiptErrorStatus: Readonly<Record<string, number>> = {
  INVALID_BUYER: 400, INVALID_REQUEST: 400,
  ORDER_NOT_FOUND: 404, RECEIPT_NOT_FOUND: 404, INVOICING_UNAVAILABLE: 404,
  ORDER_CHANGED: 409, ORDER_HAS_RECEIPT: 409, ORDER_CANCELLED: 409, RECEIPT_ID_CONFLICT: 409, NOTHING_TO_INVOICE: 409, PROFILE_INCOMPLETE: 409,
  CHECK_IN_PROGRESS: 409, NOTHING_TO_CHECK: 409,
  TOKEN_REFUSED: 422,
  CHECK_INCONCLUSIVE: 503, FILE_UNAVAILABLE: 503, PDF_RENDER_FAILED: 503, PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 503, INVOICING_MISCONFIGURED: 503,
};

/** The card row of a document just stored by the issue: the same fields the card read gets from its one row. */
export function cardRowOf(stored: ReceiptWithDocument): ReceiptCardRow {
  const { receipt, document } = stored;
  return {
    id: receipt.id, receiptKind: receipt.receiptKind, series: receipt.series, number: receipt.number, status: receipt.status, requestedAt: receipt.requestedAt,
    issuedAt: receipt.status === "issued" || receipt.status === "rejected" ? receipt.issuedAt : null, totals: receipt.totals, taxAuthority: receipt.status === "issued" ? receipt.taxAuthority : null, nextCheckAt: receipt.nextCheckAt,
    rejection: receipt.status === "rejected" ? { reason: receipt.reason, providerMessage: receipt.providerMessage, afterIssue: receipt.issuedAt !== null } : null, buyer: document.buyer,
  };
}
