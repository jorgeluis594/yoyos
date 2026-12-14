import { customerDetailLoaderSchema, customerDetailSchema } from "@shared/contracts/customer-detail";
import { customerOrderPageSchema } from "@shared/contracts/orders";
import type { NamedCustomer } from "@core/src/features/customers/application/read-customer";
import type { CustomerRevision } from "@core/src/features/customers/domain/customer-revision";
import type { AggregatePage } from "@core/src/features/orders/application/list-order-aggregates";
import { toOrderAggregateListJson } from "@core/src/features/orders/presentation/order-json";

export function toCustomerDetailJson(customer: NamedCustomer, revision: CustomerRevision) {
  return customerDetailSchema.parse({
    id: customer.id, name: customer.name, phone: customer.phone,
    document: customer.document ? { type: customer.document.type, number: customer.document.number } : null,
    lastDelivery: customer.lastDelivery, lastBilling: customer.lastBilling, revision,
  });
}

/** The customer's orders page with the projection «Ventas» shows. */
export const toCustomerOrdersJson = (page: AggregatePage) => customerOrderPageSchema.parse(toOrderAggregateListJson(page));

export type CustomerDetailParts = Readonly<{
  customer: NamedCustomer; revision: CustomerRevision; orders: AggregatePage | null; base: string; today: string;
}>;

export function toCustomerDetailLoaderJson({ customer, revision, orders, base, today }: CustomerDetailParts) {
  return customerDetailLoaderSchema.parse({
    customer: toCustomerDetailJson(customer, revision),
    orders: orders ? { kind: "loaded", list: toCustomerOrdersJson(orders) } : { kind: "failed" },
    base, today,
  });
}
