import { customerListSchema, type CustomerListJson } from "@shared/contracts/customers";
import type { CustomerListPage } from "@core/src/features/customers/application/list-customers";

/** The list page as the loader and the future API send it: dates as ISO text, no last delivery or billing. */
export function toCustomerListJson(page: CustomerListPage): CustomerListJson {
  return customerListSchema.parse({
    ...page,
    items: page.items.map((item) => ({ id: item.id, name: item.name, phone: item.phone, document: item.document, lastOrderAt: item.lastOrderAt?.toISOString() ?? null })),
  });
}
