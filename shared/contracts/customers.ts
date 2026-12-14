import { z } from "zod";
import { billingDocumentNumberValid, checkBillingDocumentNumber, orderBillingSchema } from "@shared/orders-billing";
import { internationalPhonePattern, joinPhone } from "@shared/phone";
import { customerDocumentTypes, customerSearchPattern, normalizeDocumentNumber, stripSpaces, type CustomerDocumentTypeJson } from "@shared/customer-identity";

export { customerDocumentTypes, normalizeDocumentNumber, type CustomerDocumentTypeJson };

export const customerDocumentSchema = z.strictObject({
  type: z.enum(customerDocumentTypes),
  number: z.string().transform(normalizeDocumentNumber),
}).superRefine(checkBillingDocumentNumber);
export type CustomerDocumentJson = z.output<typeof customerDocumentSchema>;

export const customerSearchQuerySchema = z.string().transform(stripSpaces).pipe(z.string().regex(customerSearchPattern));
export const customerSearchRequestSchema = z.strictObject({ q: customerSearchQuerySchema });

export const customerSummarySchema = z.strictObject({
  id: z.uuid(), name: z.string(), phone: z.string().regex(internationalPhonePattern).nullable(),
  document: customerDocumentSchema.nullable(), lastBilling: orderBillingSchema.nullable(),
});
export type CustomerSummaryJson = z.output<typeof customerSummarySchema>;
export const customerSearchResponseSchema = z.strictObject({
  customers: z.array(customerSummarySchema).max(20), truncated: z.boolean(), hasCustomers: z.boolean(),
});

/** The token of a customer's name, phone and document that the edit sends back (SHA-256, base64url). */
export const customerRevisionSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const customerRefSchema = z.strictObject({ id: z.uuid(), name: z.string() });
export const customerConflictsRequestSchema = z.strictObject({
  phone: z.string().regex(internationalPhonePattern), document: customerDocumentSchema.nullable().optional(),
});
export const customerConflictsResponseSchema = z.strictObject({ byPhone: customerRefSchema.nullable(), byDocument: customerRefSchema.nullable() });

export const orderCustomerResponseSchema = z.strictObject({
  customer: z.strictObject({
    id: z.uuid(), name: z.string().nullable(), phone: z.string().regex(internationalPhonePattern).nullable(), document: customerDocumentSchema.nullable(),
  }).nullable(),
});

/**
 * Where the text a seller typed in the customer search goes when it finds nobody: the document when it is a valid national id,
 * else Celular when it forms an international number with the form's country, else nowhere. The phone value is the typed digits.
 */
export function placeSearchText(text: string, phoneCountry: string): Readonly<{ field: "document" | "phone"; value: string }> | null {
  const value = stripSpaces(text);
  if (value === "" || !/^\d+$/.test(value)) return null;
  if (billingDocumentNumberValid("national_id", value)) return { field: "document", value };
  return internationalPhonePattern.test(joinPhone(phoneCountry, value)) ? { field: "phone", value } : null;
}
