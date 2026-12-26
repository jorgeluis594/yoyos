import { z } from "zod";
import { moneySchema, orderCustomerInputSchema } from "@shared/contracts/orders";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import { maxInStorePayments } from "@core/src/features/in-store-sales/application/charge-in-store-sale";

/** The routes of the in-store sale are used only by the web, so their schemas live here and not in `shared/contracts`. */
const items = z.array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().positive().max(maxOrderLineQuantity) })).min(1).max(maxOrderLines);
const payment = z.strictObject({ paymentId: z.uuid(), paymentMethodId: z.uuid(), amount: moneySchema });

/** What was typed for a boleta or factura; the country rules on the server judge it. */
const typed = z.string().max(300);
const voucher = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({ kind: z.literal("sales_note") }),
  z.strictObject({ kind: z.literal("consumer"), buyer: z.strictObject({ documentType: typed, documentNumber: typed, name: typed }) }),
  z.strictObject({ kind: z.literal("business"), buyer: z.strictObject({ taxId: typed, legalName: typed, address: typed }) }),
]);
export type VoucherRequest = z.infer<typeof voucher>;

export const chargeRequestSchema = z.strictObject({
  orderId: z.uuid(), shiftId: z.uuid(), sellerId: z.string().min(1), customer: orderCustomerInputSchema.optional(), items,
  expectedTotal: moneySchema, payments: z.array(payment).min(1).max(maxInStorePayments)
    .refine((values) => new Set(values.map((value) => value.paymentId)).size === values.length),
  voucher,
});
export type ChargeRequest = z.infer<typeof chargeRequestSchema>;

const sale = z.strictObject({ orderId: z.uuid(), number: z.number().int().positive(), total: moneySchema });
export const saleResponseSchema = z.strictObject({ sale });
export type ChargedSaleJson = z.infer<typeof sale>;

/** The members drop what they do not name, so a domain error parsed into one never carries its message. */
export const chargeErrorSchema = z.strictObject({ error: z.discriminatedUnion("code", [
  z.object({ code: z.literal("TOTAL_CHANGED"), total: moneySchema,
    lines: z.array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().positive(), unitPrice: moneySchema, subtotal: moneySchema })) }),
  z.object({ code: z.literal("INSUFFICIENT_STOCK"), lines: z.array(z.strictObject({ variantId: z.uuid(), available: z.number().int().nonnegative() })) }),
  z.object({ code: z.literal("VARIANT_NOT_FOUND"), variantId: z.uuid() }),
  z.object({ code: z.literal("PAYMENT_METHOD_NOT_FOUND"), paymentMethodId: z.uuid() }),
  z.object({ code: z.literal("INVALID_BUYER"), issues: z.array(z.strictObject({
    field: z.enum(["documentType", "documentNumber", "name", "taxId", "legalName", "address"]),
    rule: z.enum(["required", "format", "incomplete", "buyer_required"]) })) }),
  z.object({ code: z.enum(["PROFILE_INCOMPLETE", "TOKEN_REFUSED", "INVOICING_UNAVAILABLE", "INVALID_SALE", "PAYMENTS_DO_NOT_MATCH", "REGISTER_CLOSED", "SELLER_NOT_ACTIVE", "BRANCH_NOT_ALLOWED", "SELLER_NOT_IN_BRANCH", "ORDER_ALREADY_EXISTS",
    "PERSISTENCE_UNAVAILABLE", "INVALID_STORED_DATA"]) }),
]) });
export type ChargeErrorJson = z.infer<typeof chargeErrorSchema>["error"];

const variant = z.strictObject({
  variantId: z.uuid(), productId: z.uuid(), productName: z.string(), variantAttributes: z.record(z.string(), z.string()), sku: z.string().nullable(), unitPrice: moneySchema,
  /** Capped at 99: 99 means «99 or more». */
  available: z.number().int(),
  volumePrices: z.array(z.strictObject({ minQuantity: z.number().int(), unitPrice: moneySchema })),
  /** The variant's own photo, or the product's first one. */
  imageUrl: z.string().nullable(),
});
export type SaleVariantJson = z.infer<typeof variant>;
/** A product of the catalog with its options in saved order and every variant that can be sold. */
const catalogProduct = z.strictObject({ productId: z.uuid(), name: z.string(), imageUrl: z.string().nullable(),
  options: z.array(z.strictObject({ name: z.string(), values: z.array(z.string()) })), variants: z.array(variant).min(1) });
export type CatalogProductJson = z.infer<typeof catalogProduct>;
/** One part of the catalog. `next` asks for the following one; the categories come only with the first. */
export const catalogResponseSchema = z.strictObject({ products: z.array(catalogProduct), next: z.uuid().nullable(),
  categories: z.array(z.strictObject({ id: z.uuid(), name: z.string() })).nullable() });
export type CatalogJson = z.infer<typeof catalogResponseSchema>;
/** The units today of these variants in the warehouse of a branch. */
export const stockResponseSchema = z.strictObject({ lines: z.array(z.strictObject({ variantId: z.uuid(), available: z.number().int() })) });
export const codeResponseSchema = z.strictObject({ match: z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("sellable"), variant }),
  z.strictObject({ status: z.literal("deactivated"), name: z.string() }),
]).nullable() });
export type CodeMatchJson = z.infer<typeof codeResponseSchema>["match"];
