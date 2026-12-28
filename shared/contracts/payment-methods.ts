import { z } from "zod";
import { paymentMethodNameMaxLength, paymentMethodNumberMaxLength, paymentMethodTextMaxLength } from "@shared/payment-methods";
import { walletProviderSchema } from "@shared/wallet-providers";

export { paymentMethodNameMaxLength };
const name = z.string().trim().min(1).max(paymentMethodNameMaxLength);
const text = z.string().trim().min(1).max(paymentMethodTextMaxLength);
const shortText = z.string().trim().min(1).max(paymentMethodNumberMaxLength);
const id = z.uuid();
const version = z.number().int().positive();

const wallet = { kind: z.literal("digital_wallet"), name, visibleToBuyers: z.boolean(), provider: text, holder: text, imageId: id,
  /** `null` clears the number; without the key (a client that does not know it) an edit keeps the stored one. */
  phone: shortText.nullable().optional() };
const transfer = { kind: z.literal("bank_transfer"), name, visibleToBuyers: z.boolean(), bank: text, holder: text,
  accountNumber: shortText, cci: shortText.nullable(), imageId: id.nullable() };
const cash = { kind: z.literal("cash"), name };
/** Only the web writes methods: installed apps read the list, which keeps no card. */
const card = { kind: z.literal("card"), name };

export const createPaymentMethodSchema = z.discriminatedUnion("kind", [
  z.strictObject({ id, ...wallet }), z.strictObject({ id, ...transfer }), z.strictObject({ id, ...cash }), z.strictObject({ id, ...card })]);
export const updatePaymentMethodSchema = z.discriminatedUnion("kind", [
  z.strictObject({ version, ...wallet }), z.strictObject({ version, ...transfer }), z.strictObject({ version, ...cash }), z.strictObject({ version, ...card })]);
export const setPaymentMethodVisibilitySchema = z.strictObject({ visibleToBuyers: z.boolean() });
export const reorderPaymentMethodsSchema = z.strictObject({
  ids: z.array(id).min(1).max(100).refine((ids) => new Set(ids).size === ids.length) });

/** The URL is absent when the image could not be resolved: the method is still listed. */
const image = z.strictObject({ id, url: z.string().min(1).optional() });
const common = { id, version, name };
export const paymentMethodSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...common, kind: z.literal("digital_wallet"), visibleToBuyers: z.boolean(), provider: text,
    walletProvider: walletProviderSchema.nullable(), holder: text, image }),
  z.strictObject({ ...common, kind: z.literal("bank_transfer"), visibleToBuyers: z.boolean(), bank: text, holder: text,
    accountNumber: shortText, cci: shortText.nullable(), image: image.nullable() }),
  z.strictObject({ ...common, kind: z.literal("cash") }),
]);
export const paymentMethodsResponseSchema = z.strictObject({ methods: z.array(paymentMethodSchema).max(100), limit: z.number().int().positive() });
export const paymentMethodResponseSchema = z.strictObject({ method: paymentMethodSchema });

export const paymentMethodApiErrorSchema = z.strictObject({
  code: z.enum(["INVALID_INPUT", "INVALID_PAYMENT_QR", "QR_CHECK_UNAVAILABLE", "PAYMENT_METHOD_NAME_TAKEN", "PAYMENT_METHODS_LIMIT_REACHED",
    "PAYMENT_METHOD_ALREADY_EXISTS", "PAYMENT_METHOD_NOT_FOUND", "PAYMENT_METHOD_CHANGED", "PAYMENT_METHODS_CHANGED", "SERVICE_UNAVAILABLE"]),
  error: z.string(),
  /** Sent with PAYMENT_METHOD_ALREADY_EXISTS: the stored method. */
  method: paymentMethodSchema.optional(),
});

const [listedWallet, listedTransfer, listedCash] = paymentMethodSchema.options;
/** What the web reads: the schemas above plus a wallet's phone number and cards, which installed apps would not parse. */
export const webPaymentMethodSchema = z.discriminatedUnion("kind", [listedWallet.extend({ phone: shortText.optional() }), listedTransfer, listedCash,
  z.strictObject({ ...common, kind: z.literal("card") })]);
export const webPaymentMethodsResponseSchema = paymentMethodsResponseSchema.extend({ methods: z.array(webPaymentMethodSchema).max(100) });
export const webPaymentMethodResponseSchema = z.strictObject({ method: webPaymentMethodSchema });
export const webPaymentMethodApiErrorSchema = paymentMethodApiErrorSchema.extend({ method: webPaymentMethodSchema.optional() });

export const paymentQrCheckSchema = z.strictObject({ imageId: z.uuid() });
export const paymentQrCheckResponseSchema = z.strictObject({ status: z.enum(["verified", "not_a_qr"]) });

export type CreatePaymentMethodRequest = z.infer<typeof createPaymentMethodSchema>;
export type UpdatePaymentMethodRequest = z.infer<typeof updatePaymentMethodSchema>;
export type PaymentMethodResponse = z.infer<typeof paymentMethodSchema>;
export type PaymentMethodsResponse = z.infer<typeof paymentMethodsResponseSchema>;
export type WebPaymentMethodResponse = z.infer<typeof webPaymentMethodSchema>;
