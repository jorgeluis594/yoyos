import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { customerDocumentTypes, customerSearchPattern, normalizeDocumentNumber, stripSpaces } from "@shared/customer-identity";
import { internationalPhonePattern } from "@shared/phone";
import { billingDocumentNumberValid, type OrderBilling } from "@shared/orders-billing";

export type CustomerId = string & { readonly __brand: "CustomerId" };
export type CustomerDocumentType = "national_id" | "foreign_id" | "passport";
/** No spaces, uppercase, format checked per type. */
export type DocumentNumber = string & { readonly __brand: "DocumentNumber" };
export type CustomerDocument = Readonly<{ type: CustomerDocumentType; number: DocumentNumber }>;
/** Trimmed, 1..120 characters (the buyer name's limit). */
export type CustomerName = string & { readonly __brand: "CustomerName" };
export type PhoneNumber = string & { readonly __brand: "PhoneNumber" };
/** Another customer named in a refusal: enough to say who owns the phone or document and to open them. */
export type CustomerRef = Readonly<{ id: CustomerId; name: CustomerName }>;
export type CustomerSearchQuery = string & { readonly __brand: "CustomerSearchQuery" };
export type CustomerDelivery = Readonly<{ districtCode: string; address: string }>;
/** One of the company's payment methods, as the customer references it for its «Pago favorito». */
export type FavoritePaymentMethodId = string & { readonly __brand: "FavoritePaymentMethodId" };

export type Customer = Readonly<{
  id: CustomerId;
  /** null only on an empty contact customer. */
  name: CustomerName | null;
  phone: PhoneNumber | null;
  document: CustomerDocument | null;
  lastDelivery: CustomerDelivery | null;
  lastBilling: OrderBilling | null;
  /** «Pago favorito»: set only by the seller; it may point to a method deleted since. */
  favoritePaymentMethodId: FavoritePaymentMethodId | null;
}>;
/** The customers an identity decision looks at: the order's current one, and the owners of the typed phone and document. */
export type Candidates = Readonly<{ current: Customer | null; byPhone: Customer | null; byDocument: Customer | null }>;

export const isEmptyCustomer = (customer: Customer) => customer.document === null && customer.phone === null;

export type CustomerDocumentError = Readonly<{ code: "INVALID_DOCUMENT"; message: string }>;
export type CustomerFieldError = Readonly<{ code: "INVALID_NAME" | "INVALID_PHONE"; message: string }>;
export type InvalidQuery = Readonly<{ code: "INVALID_QUERY"; message: string }>;

export function parseCustomerDocument(raw: unknown): Result<CustomerDocument, CustomerDocumentError> {
  const invalid = err({ code: "INVALID_DOCUMENT" as const, message: "Invalid customer document" });
  if (typeof raw !== "object" || raw === null) return invalid;
  const { type, number } = raw as { type?: unknown; number?: unknown };
  const known = customerDocumentTypes.find((candidate) => candidate === type);
  if (!known || typeof number !== "string") return invalid;
  const normalized = normalizeDocumentNumber(number);
  return billingDocumentNumberValid(known, normalized) ? ok({ type: known, number: normalized as DocumentNumber }) : invalid;
}

export function parseCustomerName(raw: string): Result<CustomerName, CustomerFieldError> {
  const name = raw.trim();
  return name.length >= 1 && name.length <= 120 ? ok(name as CustomerName) : err({ code: "INVALID_NAME", message: "Invalid customer name" });
}

export function parseCustomerPhone(raw: string): Result<PhoneNumber, CustomerFieldError> {
  return internationalPhonePattern.test(raw) ? ok(raw as PhoneNumber) : err({ code: "INVALID_PHONE", message: "Invalid customer phone" });
}

/** Spaces removed, `^\+?[A-Za-z0-9]{3,20}$`. */
export function parseCustomerSearchQuery(raw: string): Result<CustomerSearchQuery, InvalidQuery> {
  const text = stripSpaces(raw);
  return customerSearchPattern.test(text) ? ok(text as CustomerSearchQuery) : err({ code: "INVALID_QUERY", message: "Invalid customer search" });
}
