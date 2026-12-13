import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Customer, CustomerDocument, PhoneNumber } from "@core/src/features/customers/domain/customer";
import type { CustomerReadError } from "@core/src/features/customers/application/settle-customer";

export type CustomerRef = Readonly<{ id: string; name: string }>;
export type FindCustomerConflictsDeps = Readonly<{
  findByIdentity: (by: Readonly<{ document: CustomerDocument } | { phone: PhoneNumber }>) => Promise<Result<Customer | null, CustomerReadError>>;
}>;

const refOf = (customer: Customer | null): CustomerRef | null => customer?.name ? { id: customer.id, name: customer.name } : null;

/** The customers that already own the typed phone or document: the seller's duplicate check of Nuevo cliente. */
export async function findCustomerConflicts(input: Readonly<{ phone: PhoneNumber; document: CustomerDocument | null }>, deps: FindCustomerConflictsDeps):
  Promise<Result<Readonly<{ byPhone: CustomerRef | null; byDocument: CustomerRef | null }>, CustomerReadError>> {
  const byPhone = await deps.findByIdentity({ phone: input.phone });
  if (!byPhone.success) return err(byPhone.error);
  const byDocument = input.document ? await deps.findByIdentity({ document: input.document }) : ok(null);
  if (!byDocument.success) return err(byDocument.error);
  return ok({ byPhone: refOf(byPhone.data), byDocument: refOf(byDocument.data) });
}
