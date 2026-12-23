/**
 * Discounts between core and its clients. Requests only add optional fields. Responses add keys only for a client that sends
 * `orderDiscountsHeader`: without it core answers the shapes installed apps parse.
 */
import { z } from "zod";
import { moneySchema } from "@shared/contracts/money";

export const orderDiscountsHeader = "x-order-discounts";

export const maxDiscountReasonLength = 200;

const discountAmountSchema = moneySchema.extend({ amount: z.number().finite().positive().max(999999999.99).multipleOf(0.01) });
const zeroOrMoreSchema = moneySchema.extend({ amount: z.number().finite().nonnegative().max(9999999999999.99).multipleOf(0.01) });

/** A whole percentage up to `maxPercent`, or an amount. */
const discountValueOf = (maxPercent: number) => z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("percent"), percent: z.number().int().min(1).max(maxPercent) }),
  z.strictObject({ kind: z.literal("amount"), amount: discountAmountSchema }),
]);
export const discountValueSchema = discountValueOf(100);
/** A blank reason is no reason. */
const reasonSchema = z.string().trim().max(maxDiscountReasonLength).nullable().transform((reason) => reason || null);

/** The discount asked for a line: absent keeps the stored one, `null` removes it. */
export const lineDiscountRequestSchema = z.strictObject({ value: discountValueOf(100), reason: reasonSchema }).nullable();
export const orderDiscountRequestSchema = z.strictObject({ value: discountValueOf(99), reason: reasonSchema }).nullable();
export const freeDeliveryLossSchema = z.enum(["refuse", "accept"]);

export const promotionSchema = z.strictObject({ id: z.uuid(), name: z.string().min(1), value: discountValueOf(99) });
export const freeDeliveryTermsSchema = z.strictObject({ id: z.uuid(), name: z.string().min(1), minimum: discountAmountSchema,
  zones: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("all") }),
    z.strictObject({ kind: z.literal("some"), zoneIds: z.array(z.uuid()) }),
  ]) });
export const manualDiscountSchema = z.strictObject({ value: discountValueSchema, reason: z.string().nullable(),
  givenBy: z.strictObject({ userId: z.string().min(1), name: z.string() }) });

/** The `discounts` of the order aggregate. */
export const orderDiscountsSchema = z.strictObject({
  lines: z.array(z.strictObject({ itemId: z.uuid(), regularUnitPrice: moneySchema, promotion: promotionSchema.nullable(), manual: manualDiscountSchema.nullable() })),
  order: manualDiscountSchema.extend({ amount: moneySchema }).nullable(),
  freeDelivery: z.strictObject({ terms: freeDeliveryTermsSchema, given: moneySchema }).nullable(),
});
export type OrderDiscountsResponse = z.infer<typeof orderDiscountsSchema>;

/** `GET /api/orders/discount-limit`. */
export const discountLimitSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unlimited") }),
  z.strictObject({ kind: z.literal("percent"), percent: z.number().int().min(1).max(100) }),
  z.strictObject({ kind: z.literal("none") }),
]);
export type DiscountLimitResponse = z.infer<typeof discountLimitSchema>;

/** The `lines[].promotions` of a cart refresh carry the value only, never the id or the name. */
export const cartPromotionValueSchema = discountValueOf(99);
/** Null when the store charges no delivery. */
export const cartFreeDeliverySchema = z.strictObject({
  offers: z.array(z.strictObject({ minimum: discountAmountSchema, allZones: z.boolean() })),
  hasAtDestination: z.boolean(),
}).nullable();

/** `maximum` null: no cap is defined. `given`: a discount was added or raised; `weighs_more`: products were removed or lowered. */
export const sellerDiscountLimitDetails = { cause: z.enum(["given", "weighs_more"]), maximum: zeroOrMoreSchema.nullable(), discounts: zeroOrMoreSchema };
export const freeDeliveryLostDetails = { reason: z.enum(["minimum", "option", "at_destination"]), minimum: zeroOrMoreSchema,
  products: zeroOrMoreSchema, deliveryCharge: zeroOrMoreSchema, total: zeroOrMoreSchema };

/** HTTP 422 `INVALID_DISCOUNT`; 409 the rest. */
export const orderDiscountErrorSchema = z.discriminatedUnion("code", [
  z.strictObject({ code: z.literal("INVALID_DISCOUNT"), error: z.string() }),
  z.strictObject({ code: z.literal("DISCOUNTS_COVER_PRODUCTS"), error: z.string() }),
  z.strictObject({ code: z.literal("SELLER_DISCOUNT_LIMIT"), error: z.string(), ...sellerDiscountLimitDetails }),
  z.strictObject({ code: z.literal("FREE_DELIVERY_LOST"), error: z.string(), ...freeDeliveryLostDetails }),
]);
export type OrderDiscountHttpError = z.infer<typeof orderDiscountErrorSchema>;
