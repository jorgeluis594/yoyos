import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** The documents a buyer's billing data can carry: the boleta's three plus the factura's RUC. */
export const billingDocumentTypes = ["national_id", "tax_id", "foreign_id", "passport"] as const;
export type BillingDocumentType = (typeof billingDocumentTypes)[number];

export const maxBillingName = 200;
export const maxBillingAddress = 200;
const maxName = maxBillingName;
const maxAddress = maxBillingAddress;

/** The buyer's billing data kept on an order: the prefill of its boleta or factura. */
export const orderBillingSchema = z.strictObject({
  documentType: z.enum(billingDocumentTypes),
  number: z.string().trim().min(1).max(12),
  name: z.string().trim().min(1).max(maxName),
  address: z.string().trim().min(1).max(maxAddress).nullable(),
});
export type OrderBilling = z.infer<typeof orderBillingSchema>;

/** What the seller typed, before it is checked. */
export type BillingInput = Readonly<{ documentType: BillingDocumentType; number: string; name: string; address: string }>;
export type BillingIssue = Readonly<{ field: "number" | "name" | "address"; rule: "required" | "format" }>;
export type BillingError = Readonly<{ code: "INVALID_BILLING"; message: string; issues: readonly BillingIssue[] }>;

/** Peru's formats, the same the receipt checks: DNI 8 digits, RUC 11 digits starting with 1 or 2, the others 1–12 letters or digits. */
const formats: Readonly<Record<BillingDocumentType, RegExp>> = {
  national_id: /^\d{8}$/, tax_id: /^[12]\d{10}$/, foreign_id: /^[A-Za-z0-9]{1,12}$/, passport: /^[A-Za-z0-9]{1,12}$/,
};

/** Whether a document number has the format of its type: the check billing and customer documents share. */
export function billingDocumentNumberValid(type: BillingDocumentType, number: string): boolean {
  return formats[type].test(number);
}

/** Zod refinement for any `{ type, number }` document: reports the number when it does not fit its type. */
export function checkBillingDocumentNumber(value: Readonly<{ type: BillingDocumentType; number: string }>, ctx: z.RefinementCtx): void {
  if (!billingDocumentNumberValid(value.type, value.number)) ctx.addIssue({ code: "custom", path: ["number"], message: "Invalid document number" });
}

/**
 * Guidance for the form and the rule core applies. Everything empty means no billing data (`null`);
 * apart from the optional fiscal address, number and name go together.
 */
export function checkOrderBilling(input: BillingInput): Result<OrderBilling | null, BillingError> {
  const number = input.number.trim();
  const name = input.name.trim();
  const address = input.address.trim();
  if (number === "" && name === "" && address === "") return ok(null);
  const issues: BillingIssue[] = [];
  if (number === "") issues.push({ field: "number", rule: "required" });
  else if (!billingDocumentNumberValid(input.documentType, number)) issues.push({ field: "number", rule: "format" });
  if (name === "") issues.push({ field: "name", rule: "required" });
  else if (name.length > maxName) issues.push({ field: "name", rule: "format" });
  if (address.length > maxAddress) issues.push({ field: "address", rule: "format" });
  return issues.length > 0 ? err({ code: "INVALID_BILLING" as const, message: "Invalid billing data", issues }) : ok({ documentType: input.documentType, number, name, address: address === "" ? null : address });
}
