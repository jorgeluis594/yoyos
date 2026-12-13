import type { BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";
import type { CustomerDocument, CustomerId, CustomerName, DocumentNumber } from "@core/src/features/customers/domain/customer";

/** The customer of a new order: one the seller picked (also Completar cliente), or one typed (Nuevo cliente, and the installed app's `{ name, phone }`). */
export type OrderCustomerInput =
  | Readonly<{ kind: "picked"; customerId: CustomerId; name: BuyerName; phone: PhoneNumber }>
  | Readonly<{ kind: "typed"; name: BuyerName; phone: PhoneNumber; document: CustomerDocument | null }>;

/** The factura the buyer asked for at checkout: RUC (a tax identifier, never a customer document), razón social and the optional fiscal address. */
export type CheckoutInvoice = Readonly<{ taxId: DocumentNumber; name: string; address: string | null }>;

/** The customer data an order reads of its current customer. The name is null only on an empty contact customer. */
export type CurrentOrderCustomer = Readonly<{ id: CustomerId; name: CustomerName | null; phone: PhoneNumber | null; document: CustomerDocument | null }>;
