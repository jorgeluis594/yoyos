import { z } from "zod";

const kind = z.enum(["consumer", "business"]);

/** `GET /api/orders/:id/tax-document`: what Yoyos did by itself about the order's document. All null for an order without any of it. */
export const orderTaxDocumentSchema = z.strictObject({
  version: z.literal(1),
  /** The document Yoyos issued by itself; one issued by hand is not here. */
  document: z.strictObject({ kind, number: z.string(), status: z.enum(["queued", "unconfirmed", "issued", "rejected"]), voided: z.boolean() }).nullable(),
  /** Null for a rejected or voided document. `line` is null once a seller opened the buyer's chat; `sendUrl` is null without a phone. */
  send: z.strictObject({
    line: z.enum(["sent", "window_closed", "to_send", "not_sent", "in_doubt", "no_phone"]).nullable(),
    at: z.iso.datetime().nullable(),
    sendUrl: z.url().nullable(),
  }).nullable(),
  /** Why the order has no document, until it has one. */
  notIssued: z.strictObject({ kind, reason: z.enum(["buyer_document_missing", "business_data_missing", "invoicing_unavailable", "failed"]) }).nullable(),
  /** The document is being issued: read again shortly. */
  preparing: z.boolean(),
});
export type OrderTaxDocumentJson = z.infer<typeof orderTaxDocumentSchema>;
