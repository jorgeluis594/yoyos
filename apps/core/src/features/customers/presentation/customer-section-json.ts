import type { z } from "zod";
import { customerListSchema, type CustomerListJson } from "@shared/contracts/customers";
import { customerDetailLoaderSchema, customerDetailSchema } from "@shared/contracts/customer-detail";
import type { customerOrderPageSchema } from "@shared/contracts/orders";
import type { CustomerListPage } from "@core/src/features/customers/application/list-customers";
import type { NamedCustomer } from "@core/src/features/customers/application/read-customer";
import type { CustomerRevision } from "@core/src/features/customers/domain/customer-revision";

/** The list page as the loader and the future API send it: dates as ISO text, no last delivery or billing. */
export function toCustomerListJson(page: CustomerListPage): CustomerListJson {
  return customerListSchema.parse({
    ...page,
    items: page.items.map((item) => ({ id: item.id, name: item.name, phone: item.phone, document: item.document, lastOrderAt: item.lastOrderAt?.toISOString() ?? null })),
  });
}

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
  orders: z.input<typeof customerOrderPageSchema> | null; base: string; today: string; country: string;
}>;

export function toCustomerDetailLoaderJson({ customer, revision, orders, base, today, country }: CustomerDetailParts) {
  return customerDetailLoaderSchema.parse({
    customer: toCustomerDetailJson(customer, revision),
    orders: orders ? { kind: "loaded", list: orders } : { kind: "failed" },
    base, today, country,
  });
}
