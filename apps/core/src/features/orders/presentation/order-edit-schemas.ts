import { z } from "zod";
import type { Money } from "@shared/money";
import type { OrderPart } from "@core/src/features/orders/domain/order-edit";
import { moneySchema } from "@shared/contracts/money";
import { agencyRecipientSchema, newOrderCustomerSchema, orderAggregateSchema, ratedDeliverySelectionSchema, recipientSchema } from "@shared/contracts/orders";
import { orderBillingSchema } from "@shared/orders-billing";
import { orderLinesSchema } from "@shared/contracts/order-items-edit";
import { orderRevisionSchema, orderRevisionsSchema } from "@shared/contracts/order-revisions";
import { customerDocumentSchema } from "@shared/contracts/customers";
import { freeDeliveryLossSchema, orderDiscountRequestSchema } from "@shared/contracts/order-discounts";

const reference = z.string().trim().max(1000).nullable().transform((value) => value || null);
/** What Editar cliente does with the customer link: pick or Cambiar a (`existing`), or Nuevo cliente with its optional personal document (`new`). Absent corrects the current customer. */
export const editCustomerTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("existing"), customerId: z.uuid() }),
  z.strictObject({ kind: z.literal("new"), document: customerDocumentSchema.nullable() }),
]);

const amendmentSchema = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("home"), recipient: recipientSchema, address: z.string().trim().min(1).max(500), instructions: reference }),
  z.strictObject({ method: z.literal("agency"), recipient: agencyRecipientSchema }),
  z.strictObject({ method: z.literal("store"), recipient: recipientSchema }),
]);

export const editOrderRequestSchema = z.strictObject({
  operation: z.literal("save_changes"),
  items: z.strictObject({ base: orderRevisionSchema, lines: orderLinesSchema, orderDiscount: orderDiscountRequestSchema.optional() }).optional(),
  /** `billing` absent leaves the order's billing data as it is; `null` clears it. `favoritePaymentMethodId` is the customer's «Pago favorito» (absent: unchanged, `null`: none). */
  customer: z.strictObject({ base: orderRevisionSchema, value: newOrderCustomerSchema.nullable(), billing: orderBillingSchema.nullable().optional(), target: editCustomerTargetSchema.optional(),
    favoritePaymentMethodId: z.uuid().nullable().optional() })
    .refine((customer) => customer.value !== null || (customer.target === undefined && customer.favoritePaymentMethodId === undefined)).optional(),
  delivery: z.strictObject({ base: orderRevisionSchema, change: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("replace"), selection: ratedDeliverySelectionSchema, expectedPrice: moneySchema.nullable() }),
    z.strictObject({ kind: z.literal("amend"), amendment: amendmentSchema }),
  ]) }).optional(),
  freeDeliveryLoss: freeDeliveryLossSchema.optional(),
}).refine((body) => body.items || body.customer || body.delivery);
export type EditOrderRequest = z.infer<typeof editOrderRequestSchema>;

/** Absent variant = not sellable; `null` = stock unknown. */
export const orderLineCatalogSchema = z.record(z.uuid(), z.strictObject({ stock: z.number().int().nonnegative().safe() })).nullable();
export const editOrderResultSchema = z.strictObject({ order: orderAggregateSchema, revisions: orderRevisionsSchema, lineCatalog: orderLineCatalogSchema,
  applied: z.array(z.enum(["items", "customer", "delivery"])) });
export type EditOrderResult = z.infer<typeof editOrderResultSchema>;

/** The amounts core sends with a refusal of `SELLER_DISCOUNT_LIMIT` or `FREE_DELIVERY_LOST`. */
export type DiscountRefusalDetails = Readonly<{ cause?: "given" | "weighs_more"; maximum?: Money | null; discounts?: Money;
  reason?: "minimum" | "option" | "at_destination"; minimum?: Money; products?: Money; deliveryCharge?: Money; total?: Money }>;

/** What the `save_changes` action answers: the saved order, a known refusal of core, or the lost answer of the client action. */
export type SaveChangesResult =
  | Readonly<{ operation: "save_changes" }> & EditOrderResult
  | Readonly<{ operation: "save_changes"; code: string; parts?: readonly OrderPart[]; variantId?: string; currentPrice?: Money; customer?: Readonly<{ id: string; name: string | null }> }> & DiscountRefusalDetails
  | Readonly<{ operation: "save_changes"; lost: "offline" | "in-doubt" }>;
