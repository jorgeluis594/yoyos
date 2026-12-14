import { createHash } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Customer } from "@core/src/features/customers/domain/customer";

/** A token over the customer's name, phone and document only: last delivery and last billing move without the dialog noticing. */
export type CustomerRevision = string & { readonly __brand: "CustomerRevision" };

export function customerRevision(customer: Pick<Customer, "name" | "phone" | "document">): CustomerRevision {
  const canonical = JSON.stringify({
    name: customer.name, phone: customer.phone,
    document: customer.document ? { type: customer.document.type, number: customer.document.number } : null,
  });
  return createHash("sha256").update(canonical).digest("base64url") as CustomerRevision;
}

export function parseCustomerRevision(raw: unknown): Result<CustomerRevision, Readonly<{ code: "INVALID_INPUT"; message: string }>> {
  return typeof raw === "string" && /^[A-Za-z0-9_-]{43}$/.test(raw) ? ok(raw as CustomerRevision) : err({ code: "INVALID_INPUT", message: "Invalid customer revision" });
}
