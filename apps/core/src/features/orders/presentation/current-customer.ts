import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { orderCustomerResponseSchema } from "@shared/contracts/customers";
import type { z } from "zod";

/** The customer an order is tied to now, as `GET /api/orders/:id/customer` and the detail loader serve it. */
export type CurrentCustomerJson = NonNullable<z.output<typeof orderCustomerResponseSchema>["customer"]>;

/** An order tied to its chat contact's empty customer counts as without a customer. */
export const hasCustomer = (customer: CurrentCustomerJson | null): customer is CurrentCustomerJson =>
  customer !== null && (customer.name !== null || customer.phone !== null || customer.document !== null);

/** «Datos actuales del cliente»: the customer's name and phone when they differ from the order's copy; `null` when there is nothing to tell. */
export function currentCustomerData(buyer: OrderAggregateResponse["buyer"], customer: CurrentCustomerJson | null): Readonly<{ name: string | null; phone: string | null }> | null {
  if (!hasCustomer(customer)) return null;
  const same = (copy: string | null | undefined, current: string | null) => (copy ?? "").trim() === (current ?? "").trim();
  if (same(buyer?.name, customer.name) && same(buyer?.phone, customer.phone)) return null;
  return { name: customer.name, phone: customer.phone };
}
