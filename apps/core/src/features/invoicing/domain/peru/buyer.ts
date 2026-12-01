import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { DocumentType, ReceiptBuyer, TaxId } from "@core/src/features/invoicing/domain/receipt";

export type BuyerIssue = Readonly<{ field: "documentType" | "documentNumber" | "name" | "taxId" | "legalName" | "address"; rule: "required" | "format" | "incomplete" | "buyer_required" }>;
export type BuyerError = Readonly<{ code: "INVALID_BUYER"; message: string; issues: readonly BuyerIssue[] }>;

/** A boleta above this total requires the buyer's document and name. */
export const anonymousBoletaLimit: Money = { amount: 700, currency: "PEN" };

const taxIdPattern = /^[12]\d{10}$/;
const dniPattern = /^\d{8}$/;
const alphanumeric12 = /^[A-Za-z0-9]{1,12}$/;
const personTypes = ["dni", "foreign_id", "passport"] as const;

export function isTaxId(value: string): value is TaxId {
  return taxIdPattern.test(value);
}

const fail = (...issues: BuyerIssue[]): Result<never, BuyerError> => err({ code: "INVALID_BUYER", message: "Invalid buyer data", issues });
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Boleta input: `{ documentType, documentNumber, name }`. Factura input: `{ taxId, legalName, address }`. */
export function parseReceiptBuyer(documentType: DocumentType, total: Money, input: unknown): Result<ReceiptBuyer, BuyerError> {
  const fields = isRecord(input) ? input : {};
  return documentType === "factura" ? parseBusiness(fields) : parsePerson(total, fields);
}

function parseBusiness(fields: Record<string, unknown>): Result<ReceiptBuyer, BuyerError> {
  const taxId = text(fields.taxId);
  const legalName = text(fields.legalName);
  const address = text(fields.address);
  const issues: BuyerIssue[] = [];
  if (!taxId) issues.push({ field: "taxId", rule: "required" });
  else if (!isTaxId(taxId)) issues.push({ field: "taxId", rule: "format" });
  if (!legalName) issues.push({ field: "legalName", rule: "required" });
  else if (legalName.length > 200) issues.push({ field: "legalName", rule: "format" });
  if (address.length > 200) issues.push({ field: "address", rule: "format" });
  if (issues.length > 0 || !isTaxId(taxId)) return fail(...issues);
  return ok({ kind: "business", taxId, legalName, address: address || null });
}

function parsePerson(total: Money, fields: Record<string, unknown>): Result<ReceiptBuyer, BuyerError> {
  const number = text(fields.documentNumber);
  const name = text(fields.name);
  if (!number && !name) {
    return total.amount > anonymousBoletaLimit.amount
      ? fail({ field: "documentNumber", rule: "buyer_required" }, { field: "name", rule: "buyer_required" })
      : ok({ kind: "anonymous" });
  }
  if (!number || !name) return fail(...(!number ? [{ field: "documentNumber", rule: "incomplete" } as const] : []), ...(!name ? [{ field: "name", rule: "incomplete" } as const] : []));
  const type = personTypes.find((candidate) => candidate === fields.documentType);
  if (type === undefined) return fail({ field: "documentType", rule: "required" });
  const issues: BuyerIssue[] = [];
  if (!(type === "dni" ? dniPattern : alphanumeric12).test(number)) issues.push({ field: "documentNumber", rule: "format" });
  if (name.length > 200) issues.push({ field: "name", rule: "format" });
  return issues.length > 0 ? fail(...issues) : ok({ kind: "person", document: { type, number }, name });
}
