/** A payment request that names a method of the company's list. */
type ListedPayment = Readonly<{ paymentMethodId: string }>;

/**
 * Until payments with a listed method are recorded (T4), only the catalog shape is accepted; a listed choice is answered as
 * PAYMENT_METHOD_NOT_FOUND by the routes. No client sends it before the web and mobile choices ship.
 */
export function isCatalogPayment<T extends object>(payment: T): payment is Exclude<T, ListedPayment> {
  return !("paymentMethodId" in payment);
}
