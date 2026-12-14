import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Customer, CustomerId, CustomerName } from "@core/src/features/customers/domain/customer";
import { customerRevision, type CustomerRevision } from "@core/src/features/customers/domain/customer-revision";
import type { CustomerReadError } from "@core/src/features/customers/application/settle-customer";

/** A customer that has a name: the only kind the seller's section shows. */
export type NamedCustomer = Customer & Readonly<{ name: CustomerName }>;
export type ReadCustomerAccess = Readonly<{ companyId: string; userId: string }>;
export type CustomerNotFound = Readonly<{ code: "CUSTOMER_NOT_FOUND"; message: string }>;
export type ReadCustomerError = CustomerReadError | CustomerNotFound;
export type ReadCustomerDeps = Readonly<{ findCustomer: (id: CustomerId) => Promise<Result<Customer | null, CustomerReadError>> }>;

const notFound = () => err({ code: "CUSTOMER_NOT_FOUND" as const, message: "Customer not found" });

/** A malformed id, a missing customer, another company's customer and an unnamed one answer the same not found. */
export async function readCustomer(input: Readonly<{ customerId: string }>, _access: ReadCustomerAccess, deps: ReadCustomerDeps):
  Promise<Result<Readonly<{ customer: NamedCustomer; revision: CustomerRevision }>, ReadCustomerError>> {
  if (!z.uuid().safeParse(input.customerId).success) return notFound();
  const found = await deps.findCustomer(input.customerId as CustomerId);
  if (!found.success) return found;
  const customer = found.data;
  if (customer === null || customer.name === null) return notFound();
  const named = customer as NamedCustomer;
  return ok({ customer: named, revision: customerRevision(named) });
}
