import type { z } from "zod";
import { customerDetailLoaderSchema, customerDetailSchema } from "@shared/contracts/customer-detail";
import type { customerOrderPageSchema } from "@shared/contracts/orders";
import type { NamedCustomer } from "@core/src/features/customers/application/read-customer";
import type { CustomerRevision } from "@core/src/features/customers/domain/customer-revision";

export function toCustomerDetailJson(customer: NamedCustomer, revision: CustomerRevision) {
  return customerDetailSchema.parse({
    id: customer.id, name: customer.name, phone: customer.phone,
    document: customer.document ? { type: customer.document.type, number: customer.document.number } : null,
    lastDelivery: customer.lastDelivery, lastBilling: customer.lastBilling, revision,
  });
}

export type CustomerDetailParts = Readonly<{
  customer: NamedCustomer; revision: CustomerRevision;
  /** The orders page already in the projection «Ventas» shows (the route builds it); the loader schema validates it. */
  orders: z.input<typeof customerOrderPageSchema> | null; base: string; today: string;
}>;

export function toCustomerDetailLoaderJson({ customer, revision, orders, base, today }: CustomerDetailParts) {
  return customerDetailLoaderSchema.parse({
    customer: toCustomerDetailJson(customer, revision),
    orders: orders ? { kind: "loaded", list: orders } : { kind: "failed" },
    base, today,
  });
}
