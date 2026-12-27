/**
 * The bodies of the in-store sale, exchanged by core and the app; core's web page routes answer the same ones.
 * Requests are strict: an unknown field is a client bug. Responses are tolerant, so a later field does not break an installed app.
 */
import { z } from "zod";
import { moneySchema } from "@shared/contracts/money";
import { orderCustomerInputSchema } from "@shared/contracts/orders";
import { maxInStorePayments } from "@shared/in-store-charge";
import type { ChargedSale, ChargeRefusal, CodeMatch, SaleProduct, SaleVariant, SaleVoucher, VoucherOptions } from "@shared/in-store-sale";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";

const items = z.array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().positive().max(maxOrderLineQuantity) })).min(1).max(maxOrderLines);
const payment = z.strictObject({ paymentId: z.uuid(), paymentMethodId: z.uuid(), amount: moneySchema });

/** What was typed for a boleta or factura; the country rules on the server judge it. */
const typed = z.string().max(300);
const issuedKinds = [
  z.strictObject({ kind: z.literal("sales_note") }),
  z.strictObject({ kind: z.literal("consumer"), buyer: z.strictObject({ documentType: typed, documentNumber: typed, name: typed }) }),
  z.strictObject({ kind: z.literal("business"), buyer: z.strictObject({ taxId: typed, legalName: typed, address: typed }) }),
] as const;
const voucher = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("none") }), ...issuedKinds]) satisfies z.ZodType<SaleVoucher>;

export const chargeRequestSchema = z.strictObject({
  orderId: z.uuid(), shiftId: z.uuid(), sellerId: z.string().min(1), customer: orderCustomerInputSchema.optional(), items,
  expectedTotal: moneySchema, payments: z.array(payment).min(1).max(maxInStorePayments)
    .refine((values) => new Set(values.map((value) => value.paymentId)).size === values.length),
  voucher,
});
export type ChargeRequest = z.infer<typeof chargeRequestSchema>;

/** `POST /api/in-store-sales/:orderId/voucher`: the same `documentId` again answers the same document. */
export const voucherRequestSchema = z.strictObject({ documentId: z.uuid(), voucher: z.discriminatedUnion("kind", issuedKinds), customerName: typed });
export type VoucherRequest = z.infer<typeof voucherRequestSchema>;
export const voucherResponseSchema = z.object({ documentId: z.uuid() });

const sale = z.object({ orderId: z.uuid(), number: z.number().int().positive(), total: moneySchema }) satisfies z.ZodType<ChargedSale>;
export const saleResponseSchema = z.object({ sale });

/** Why a charge was refused. The members drop what they do not name, so a domain error parsed into one never carries its message. */
export const chargeRefusalSchema = z.discriminatedUnion("code", [
  z.object({ code: z.literal("TOTAL_CHANGED"), total: moneySchema,
    lines: z.array(z.object({ variantId: z.uuid(), quantity: z.number().int().positive(), unitPrice: moneySchema, subtotal: moneySchema })) }),
  z.object({ code: z.literal("INSUFFICIENT_STOCK"), lines: z.array(z.object({ variantId: z.uuid(), available: z.number().int().nonnegative() })) }),
  z.object({ code: z.literal("VARIANT_NOT_FOUND"), variantId: z.uuid() }),
  z.object({ code: z.literal("PAYMENT_METHOD_NOT_FOUND"), paymentMethodId: z.uuid() }),
  z.object({ code: z.literal("INVALID_BUYER"), issues: z.array(z.object({
    field: z.enum(["documentType", "documentNumber", "name", "taxId", "legalName", "address"]),
    rule: z.enum(["required", "format", "incomplete", "buyer_required"]) })) }),
  z.object({ code: z.enum(["PROFILE_INCOMPLETE", "TOKEN_REFUSED", "INVOICING_UNAVAILABLE", "INVALID_SALE", "PAYMENTS_DO_NOT_MATCH", "REGISTER_CLOSED", "SELLER_NOT_ACTIVE", "BRANCH_NOT_ALLOWED", "SELLER_NOT_IN_BRANCH", "ORDER_ALREADY_EXISTS",
    "PERSISTENCE_UNAVAILABLE", "INVALID_STORED_DATA"]) }),
]) satisfies z.ZodType<ChargeRefusal>;

const variant = z.object({
  variantId: z.uuid(), productId: z.uuid(), productName: z.string(), variantAttributes: z.record(z.string(), z.string()), sku: z.string().nullable(), unitPrice: moneySchema,
  /** Capped at 99: 99 means «99 or more». */
  available: z.number().int(),
  volumePrices: z.array(z.object({ minQuantity: z.number().int(), unitPrice: moneySchema })),
  /** The variant's own photo, or the product's first one. */
  imageUrl: z.string().nullable(),
}) satisfies z.ZodType<SaleVariant>;
const catalogProduct = z.object({ productId: z.uuid(), name: z.string(), imageUrl: z.string().nullable(),
  options: z.array(z.object({ name: z.string(), values: z.array(z.string()) })), variants: z.array(variant).min(1) }) satisfies z.ZodType<SaleProduct>;
/** One part of the catalog. `next` asks for the following one; the categories come only with the first. */
export const catalogResponseSchema = z.object({ products: z.array(catalogProduct), next: z.uuid().nullable(),
  categories: z.array(z.object({ id: z.uuid(), name: z.string() })).nullable() });
export type CatalogResponse = z.infer<typeof catalogResponseSchema>;
/** The units today of these variants in the warehouse of a branch. */
export const stockResponseSchema = z.object({ lines: z.array(z.object({ variantId: z.uuid(), available: z.number().int() })) });
const codeMatch = z.discriminatedUnion("status", [
  z.object({ status: z.literal("sellable"), variant }),
  z.object({ status: z.literal("deactivated"), name: z.string() }),
]).nullable() satisfies z.ZodType<CodeMatch>;
export const codeResponseSchema = z.object({ match: codeMatch });

const voucherOptions = z.enum(["unavailable", "sales_note_only", "all"]) satisfies z.ZodType<VoucherOptions>;
/** `GET /api/in-store-sales/options`: who can be named «Vendedor» and what can be issued; `null` when it could not be read. */
export const saleOptionsResponseSchema = z.object({ people: z.array(z.object({ id: z.string().min(1), name: z.string() })), voucherOptions: voucherOptions.nullable() });
export type SaleOptionsResponse = z.infer<typeof saleOptionsResponseSchema>;
