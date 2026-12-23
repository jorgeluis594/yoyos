import { z } from "zod";
import { moneySchema } from "@shared/contracts/money";
import { deliveryExtraFeeSchema, deliveryPaymentSchema } from "@shared/contracts/delivery-settings";
import { peruDeliveryDistrictSchema } from "@shared/contracts/peru-location";
import { freeDeliveryTermsSchema } from "@shared/contracts/order-discounts";

export const createQuotationRequestSchema = z.strictObject({
  orderId: z.uuid().optional(),
  trigger: z.enum(["picked", "automatic"]).optional(),
  destination: z.strictObject({
    country: z.string(), districtCode: z.string(),
    address: z.string().nullable().optional(), instructions: z.string().nullable().optional(),
  }),
});
export const quotationDestinationSchema = z.strictObject({
  country: z.literal("PE"), districtCode: z.string().regex(/^\d{6}$/),
  address: z.string().min(1).max(500).nullable(), instructions: z.string().min(1).max(1000).nullable(),
});
const ratePriceSchema = moneySchema.extend({ amount: z.number().finite().min(0).max(9999999999999.99).multipleOf(0.01) });
const rateFields = {
  id: z.uuid(), optionId: z.uuid(), name: z.string().trim().min(1).max(120), zoneName: z.string().trim().min(1).max(120),
  price: ratePriceSchema.nullable(),
  deliveryPayment: deliveryPaymentSchema,
  extraFee: deliveryExtraFeeSchema.nullable(),
};
export const quotedAgencySchema = z.strictObject({
  id: z.uuid(), name: z.string().trim().min(1).max(120), address: z.string().trim().min(1).max(500),
  location: peruDeliveryDistrictSchema, courier: z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(120) }),
});
/** `zoneId`, the zone of the option, is the seller's only, and sent only to a client that reads discounts. */
const sellerRateFields = { ...rateFields, zoneId: z.uuid().optional() };
export const deliveryRateSchema = z.discriminatedUnion("method", [
  z.strictObject({ ...sellerRateFields, method: z.literal("home") }),
  z.strictObject({ ...sellerRateFields, method: z.literal("agency"), agencies: z.array(quotedAgencySchema).min(1) }),
]);
const buyerRateFields = { ...rateFields, orderTotal: ratePriceSchema, deliveryCharge: ratePriceSchema.optional() };
/** A buyer's rate also carries the order total core computes for it, so the checkout never sums amounts in the browser. */
export const buyerDeliveryRateSchema = z.discriminatedUnion("method", [
  z.strictObject({ ...buyerRateFields, method: z.literal("home") }),
  z.strictObject({ ...buyerRateFields, method: z.literal("agency"), agencies: z.array(quotedAgencySchema).min(1) }),
]);
export const quotationResponseSchema = z.strictObject({
  id: z.uuid(), destination: quotationDestinationSchema, createdAt: z.iso.datetime(), rates: z.array(deliveryRateSchema),
  /** The active free deliveries, sent only to a client that reads discounts. */
  freeDeliveries: z.array(freeDeliveryTermsSchema).optional(),
});
export const buyerQuotationResponseSchema = z.strictObject({
  id: z.uuid(), destination: quotationDestinationSchema, createdAt: z.iso.datetime(), rates: z.array(buyerDeliveryRateSchema),
});
export const quotationApiErrorSchema = z.strictObject({
  code: z.enum(["INVALID_INPUT", "INVALID_DELIVERY_SETTINGS", "INVALID_DELIVERY_RATE", "INVALID_DESTINATION", "INVALID_DISTRICT",
    "UNSUPPORTED_COUNTRY", "CHECKOUT_UNAVAILABLE", "ORDER_CANCELLED", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"]),
  error: z.string(), field: z.enum(["destination", "address", "instructions"]).optional(), districtCode: z.string().optional(),
});
export type CreateQuotationRequest = z.infer<typeof createQuotationRequestSchema>;
export type QuotationDestinationContract = z.infer<typeof quotationDestinationSchema>;
export type QuotedAgencyContract = z.infer<typeof quotedAgencySchema>;
export type DeliveryRateContract = z.infer<typeof deliveryRateSchema>;
export type QuotationResponse = z.infer<typeof quotationResponseSchema>;
export type BuyerDeliveryRateContract = z.infer<typeof buyerDeliveryRateSchema>;
export type BuyerQuotationResponse = z.infer<typeof buyerQuotationResponseSchema>;
