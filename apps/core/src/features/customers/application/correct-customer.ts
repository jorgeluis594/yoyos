import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Customer, CustomerId, CustomerName, PhoneNumber } from "@core/src/features/customers/domain/customer";
import { sellerCorrection, type IdentityField, type PhoneConflict } from "@core/src/features/customers/domain/customer-updates";
import type { SettleDeps, SettleError } from "@core/src/features/customers/application/settle-customer";

export type CorrectCustomerInput = Readonly<{ customerId: CustomerId; name?: CustomerName; phone?: PhoneNumber }>;
export type CustomerNotFound = Readonly<{ code: "CUSTOMER_NOT_FOUND"; message: string }>;
export type CorrectCustomerError = SettleError | CustomerNotFound | PhoneConflict;

/** Editar cliente on an order whose customer is real: only the fields the seller changed are written, and a phone another customer owns is refused. */
export async function correctCustomer(input: CorrectCustomerInput, deps: SettleDeps): Promise<Result<Readonly<{ customer: Customer; written: readonly IdentityField[] }>, CorrectCustomerError>> {
  const locked = await deps.lockIdentity("correct_customer");
  if (!locked.success) return locked;
  const candidates = await deps.loadCandidates({ current: input.customerId, phone: input.phone ?? null, document: null });
  if (!candidates.success) return candidates;
  const { current, byPhone } = candidates.data;
  if (!current) return err({ code: "CUSTOMER_NOT_FOUND", message: "Customer not found" });
  const change = sellerCorrection(current, { ...input.name === undefined ? {} : { name: input.name }, ...input.phone === undefined ? {} : { phone: input.phone } }, byPhone);
  if (!change.success) return change;
  if (Object.keys(change.data).length === 0) return ok({ customer: current, written: [] });
  const saved = await deps.updateIdentity(current.id, change.data);
  return saved.success ? ok({ customer: saved.data, written: (["name", "phone", "document"] as const).filter((field) => change.data[field] !== undefined) }) : err(saved.error);
}
