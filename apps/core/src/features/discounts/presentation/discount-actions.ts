import { data } from "react-router";
import { z } from "zod";
import type { DiscountState } from "@shared/discounts";
import type { Money } from "@shared/money";
import type { DiscountError, DiscountField } from "@core/src/features/discounts/domain/discount";
import type { SellerCap } from "@core/src/features/discounts/domain/seller-cap";

/** The JSON bodies of the web actions of «Descuentos». Business limits are the domain's; these only fix the shape. */
const id = z.uuid();
/** Only a bound: whether it is a day, a year of five digits included, is the domain's answer, which names the field. */
const day = z.string().max(40);
const version = z.number().int().positive().nullable();

export const listActionSchema = z.discriminatedUnion("intent", [
  z.strictObject({ intent: z.literal("switch"), kind: z.enum(["promotion", "free_delivery"]), id, on: z.boolean() }),
  z.strictObject({ intent: z.literal("save_cap"), percent: z.number().nullable(), version: z.number().int().min(0) }),
]);

export const promotionBodySchema = z.strictObject({
  id, version, name: z.string().max(200),
  value: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("percent"), percent: z.number() }), z.strictObject({ kind: z.literal("amount"), amount: z.number() })]),
  productIds: z.array(id).max(1000), startsOn: day, endsOn: day,
});

export const freeDeliveryBodySchema = z.strictObject({
  id, version, name: z.string().max(200), minimum: z.number(),
  zones: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("all") }), z.strictObject({ kind: z.literal("some"), zoneIds: z.array(id).max(1000) })]),
  startsOn: day, endsOn: day.nullable(),
});

export type ListActionBody = z.infer<typeof listActionSchema>;
export type PromotionBody = z.infer<typeof promotionBodySchema>;
export type FreeDeliveryBody = z.infer<typeof freeDeliveryBodySchema>;

export type DiscountFailure = Readonly<{
  ok: false;
  /** `NOT_SENT` and `IN_DOUBT` are the client's: the request never left, or its answer was lost. */
  code: DiscountError["code"] | "NOT_SENT" | "IN_DOUBT";
  field?: DiscountField;
  productName?: string;
  price?: Money;
  productIds?: readonly string[];
  zoneIds?: readonly string[];
}>;

export type DiscountActionResult =
  | Readonly<{ ok: true; created?: boolean; state?: DiscountState; cap?: SellerCap }>
  | DiscountFailure;

const statusOf: Readonly<Record<DiscountError["code"], number>> = {
  INVALID_DISCOUNT: 422, PRODUCTS_UNAVAILABLE: 409, ZONES_UNAVAILABLE: 409, ZONES_SWITCHED_OFF: 409, AMOUNT_REACHES_PRICE: 422,
  DISCOUNT_CHANGED: 409, DISCOUNT_ENDED: 409, DISCOUNT_NOT_FOUND: 404, PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 500,
};

export const replyAction = (body: DiscountActionResult, status = 200) => data(body, { status });

/** The error as the screen reads it: its code and data, without the log message. */
export function replyError(error: DiscountError) {
  const body: DiscountFailure & { message?: string } = { ok: false, ...error };
  delete body.message;
  return replyAction(body, statusOf[error.code]);
}
