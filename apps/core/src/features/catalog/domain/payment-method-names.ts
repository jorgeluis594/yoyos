import type { BuyerPaymentMethod } from "@core/src/features/companies/domain/payment-method";

/** What a visitor reads about the methods the checkout offers: their names, in the seller's order, never numbers or images. */
export function paymentMethodNames(methods: readonly BuyerPaymentMethod[]): readonly string[] {
  return methods.map((method) => method.name);
}
