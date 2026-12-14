import type { BuyerData, BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";
import type { Customer, CustomerDocument, CustomerId, CustomerName, DocumentNumber, FavoritePaymentMethodId, PhoneNumber as CustomerPhone } from "@core/src/features/customers/domain/customer";

/** The customer of a new order: one the seller picked (also Completar cliente), or one typed (Nuevo cliente, and the installed app's `{ name, phone }`). */
export type OrderCustomerInput =
  | Readonly<{ kind: "picked"; customerId: CustomerId; name: BuyerName; phone: PhoneNumber }>
  | Readonly<{ kind: "typed"; name: BuyerName; phone: PhoneNumber; document: CustomerDocument | null }>;

/** The factura the buyer asked for at checkout: RUC (a tax identifier, never a customer document), razón social and the optional fiscal address. */
export type CheckoutInvoice = Readonly<{ taxId: DocumentNumber; name: string; address: string | null }>;

/** The customer data an order reads of its current customer. The name is null only on an empty contact customer. */
export type CurrentOrderCustomer = Readonly<{ id: CustomerId; name: CustomerName | null; phone: PhoneNumber | null; document: CustomerDocument | null; favoritePaymentMethodId: FavoritePaymentMethodId | null }>;

/** The buyer's name and phone as the customers feature brands them. `BuyerData` already passed the same limits at the edge, so this only changes the types. */
export const typedIdentityOf = (value: BuyerData): Readonly<{ name: CustomerName; phone: CustomerPhone }> =>
  ({ name: value.name as string as CustomerName, phone: value.phone as string as CustomerPhone });

/** A customer with neither document nor phone: what a WhatsApp contact holds until a sale gives it data. */
export const isEmptyContactCustomer = (customer: Pick<Customer, "document" | "phone">): boolean => customer.document === null && customer.phone === null;
