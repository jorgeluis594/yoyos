import { z } from "zod";
import { internationalPhonePattern } from "@shared/phone";
import { billingDocumentNumberValid, maxBillingAddress, maxBillingName } from "@shared/orders-billing";
import { customerDocumentSchema } from "@shared/contracts/customers";
import { agencyDeliverySnapshotSchema, homeDeliverySnapshotSchema, ratedDeliverySelectionSchema, storeDeliverySnapshotSchema } from "@shared/contracts/orders";
import { moneySchema } from "@shared/contracts/money";
import { areaSelectionSchema } from "@shared/contracts/location";
import { storeDeliverySettingsSchema } from "@shared/contracts/delivery-settings";
import { dispatchDateSchema } from "@shared/contracts/delivery-dispatch";

export const checkoutPathSchema = z.strictObject({ orderId: z.uuid() });
const e164 = z.string().regex(internationalPhonePattern);
/** `document` is missing (read as null) in a page opened before the deploy. */
export const checkoutBuyerSchema = z.strictObject({ name: z.string().trim().min(1), phone: e164, document: customerDocumentSchema.nullable().optional() });
/** The buyer asked for a factura: RUC (a tax identifier, never a customer document), razón social and an optional fiscal address. Missing means no invoice. */
export const checkoutInvoiceSchema = z.strictObject({
  taxId: z.string().transform((value) => value.replace(/\s+/g, "")).refine((value) => billingDocumentNumberValid("tax_id", value), { message: "Invalid tax identifier" }),
  name: z.string().trim().min(1).max(maxBillingName),
  /** A blank fiscal address arrives as null, so billing can fall back to the customer's last one. */
  address: z.string().trim().max(maxBillingAddress).nullable().transform((value) => value === "" ? null : value),
});
export type CheckoutInvoiceRequest = z.output<typeof checkoutInvoiceSchema>;
/** The public lookup of a customer by an exact document or phone, on a pending checkout. */
export const checkoutLookupSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("document"), document: customerDocumentSchema }),
  z.strictObject({ kind: z.literal("phone"), phone: e164 }),
]);
export type CheckoutLookupRequest = z.output<typeof checkoutLookupSchema>;
export const checkoutLookupResponseSchema = z.strictObject({ match: z.strictObject({ name: z.string(), phone: e164.nullable().optional() }).nullable() });
const checkoutMoneySchema = moneySchema.extend({ amount: z.number().finite().nonnegative().refine((value) => /^\d+(?:\.\d{1,2})?$/.test(String(value))) });
/** `favoritePaymentMethodId` is a hidden field of the private design's checkout: it becomes the customer's «Pago favorito» when they have none. */
export const confirmCheckoutSchema = z.strictObject({ buyer: checkoutBuyerSchema, invoice: checkoutInvoiceSchema.nullable().optional(), expectedTotal: checkoutMoneySchema,
  favoritePaymentMethodId: z.uuid().optional() });
export type ConfirmCheckoutRequest = z.infer<typeof confirmCheckoutSchema>;
export const checkoutDeliveryChangeSchema = z.discriminatedUnion("kind", [
  /** `recipient` only travels with the form, to say who receives the delivery that is kept; it is never stored as such. */
  z.strictObject({ kind: z.literal("keep"), recipient: z.strictObject({ name: z.string(), phone: z.string() }).optional() }),
  z.strictObject({ kind: z.literal("replace"), selection: ratedDeliverySelectionSchema, expectedPrice: checkoutMoneySchema.nullable(),
    /** The dispatch day the buyer chose; absent is none. */
    dispatchDay: dispatchDateSchema.nullable().optional() }),
]);
/** `otherRecipient` only travels with the form: it is never stored. Without it the buyer is the recipient. */
export const confirmCheckoutDeliverySchema = confirmCheckoutSchema.extend({ delivery: checkoutDeliveryChangeSchema, otherRecipient: z.boolean().default(false) });
export type ConfirmCheckoutDeliveryRequest = z.infer<typeof confirmCheckoutDeliverySchema>;
export const checkoutLinkSchema = z.strictObject({ url: z.url() });
const checkoutLocationMethodSchema = z.discriminatedUnion("offered", [
  z.strictObject({ offered: z.literal(false) }),
  z.strictObject({ offered: z.literal(true), places: areaSelectionSchema }),
]);
export const checkoutDeliveryOptionsSchema = z.strictObject({
  home: checkoutLocationMethodSchema, agency: checkoutLocationMethodSchema, store: storeDeliverySettingsSchema,
});
export type CheckoutDeliveryOptions = z.output<typeof checkoutDeliveryOptionsSchema>;
export const publicCheckoutDeliverySchema = z.discriminatedUnion("method", [
  homeDeliverySnapshotSchema.omit({ recordedBy: true }),
  agencyDeliverySnapshotSchema.omit({ recordedBy: true }),
  storeDeliverySnapshotSchema.omit({ recordedBy: true }),
]);
const lastRecipientDocumentSchema = z.strictObject({ documentType: z.enum(["national_id", "foreign_id", "passport"]), document: z.string() });
export const publicCheckoutSchema = z.strictObject({
  companyName: z.string(), number: z.number().int().safe().min(1001),
  buyer: z.strictObject({ name: z.string().nullable(), phone: z.string().nullable(), document: customerDocumentSchema.nullable().optional() }).nullable(),
  /** The seller-entered prefill: a tax billing on the order, as the factura the buyer would ask for. */
  invoice: checkoutInvoiceSchema.nullable().optional(),
  /** The customer's last home or agency delivery: where the form starts when the order has no delivery. */
  lastDelivery: z.discriminatedUnion("method", [
    z.strictObject({ method: z.literal("home"), districtCode: z.string(), address: z.string(), recipientDocument: lastRecipientDocumentSchema.nullable() }),
    z.strictObject({ method: z.literal("agency"), districtCode: z.string(), agencyId: z.string(), recipientDocument: lastRecipientDocumentSchema.nullable() }),
  ]).optional(),
  items: z.array(z.strictObject({ productName: z.string(), variantAttributes: z.record(z.string(), z.string()), sku: z.string().nullable(),
    // `z.httpUrl()` rejects IP and localhost hosts, which local storage endpoints use.
    imageUrl: z.url({ protocol: /^https?$/ }).nullable(),
    quantity: z.number().int().positive().safe(), unitPrice: checkoutMoneySchema, subtotal: checkoutMoneySchema,
    /** The price before the product discount. The public checkout never carries the promotion, the reason or who gave it. */
    regularUnitPrice: checkoutMoneySchema.optional() })).min(1),
  itemsTotal: checkoutMoneySchema, deliveryCost: checkoutMoneySchema.nullable(), total: checkoutMoneySchema,
  /** The order discount and what is charged for the delivery, 0 when it is free. */
  discountAmount: checkoutMoneySchema.optional(), deliveryCharge: checkoutMoneySchema.optional(),
  delivery: publicCheckoutDeliverySchema.nullable(),
  /** What the order saves, before the delivery and with the one it has. Absent without savings and on a cancelled order. */
  savings: z.strictObject({ beforeDelivery: checkoutMoneySchema, withDelivery: checkoutMoneySchema }).optional(),
  /** The dispatch day and arrival date, present only when there is an arrival date: a day the seller noted without one is never shown. */
  dispatch: z.strictObject({ day: dispatchDateSchema, arrival: dispatchDateSchema }).nullable().optional(),
  state: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("pending") }),
    z.strictObject({ kind: z.literal("confirmed"), confirmedAt: z.iso.datetime() }), z.strictObject({ kind: z.literal("cancelled") })]),
}).refine((value) => value.state.kind !== "confirmed" || checkoutBuyerSchema.safeParse(value.buyer).success,
  { message: "Confirmed checkout requires complete buyer data", path: ["buyer"] });
export type PublicCheckoutResponse = z.infer<typeof publicCheckoutSchema>;
