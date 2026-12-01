import { z } from "zod";
import { fiscalProfileSchema, providerTokenSchema, type FiscalProfileView } from "@core/src/features/invoicing/domain/peru/fiscal-profile";

const issuerRequest = z.strictObject({ taxId: z.string(), legalName: z.string(), tradeName: z.string(), address: z.string(), districtCode: z.string(), establishmentCode: z.string() });
const seriesRequest = z.strictObject({ series: z.string(), nextNumber: z.string() });

/** What the browser sends: the typed texts. The token is kept or replaced, never read back. */
export const saveFiscalProfileRequestSchema = z.strictObject({
  issuer: issuerRequest,
  series: z.strictObject({ boleta: seriesRequest, factura: seriesRequest }),
  token: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("keep") }), z.strictObject({ kind: z.literal("replace"), value: z.string() })]),
});
export type SaveFiscalProfileRequest = z.infer<typeof saveFiscalProfileRequestSchema>;

const viewSchema = z.strictObject({
  issuer: z.strictObject({ taxId: z.string(), legalName: z.string(), tradeName: z.string().nullable(), address: z.string(), districtCode: z.string(), establishmentCode: z.string() }),
  series: z.strictObject({ boleta: z.strictObject({ series: z.string(), nextNumber: z.number() }), factura: z.strictObject({ series: z.string(), nextNumber: z.number() }) }),
  tokenSaved: z.literal(true),
});
/** The profile as the page reads it: `tokenSaved` is the only trace of the token. */
export const fiscalProfileResponseSchema = z.strictObject({ profile: viewSchema.nullable() });
export type FiscalProfileResponse = z.infer<typeof fiscalProfileResponseSchema>;

export function toFiscalProfileResponse(profile: FiscalProfileView | null): FiscalProfileResponse {
  return fiscalProfileResponseSchema.parse({ profile: profile && { issuer: profile.issuer, series: profile.series, tokenSaved: true } });
}

/** The form validates with the domain's rules; `message` is the rule that failed (`required`, `format`). The token is required only while none is saved. */
export const fiscalProfileFormSchema = (tokenRequired: boolean) => fiscalProfileSchema.extend({
  token: tokenRequired ? providerTokenSchema : z.string().trim().max(500, "format"),
});
export type FiscalProfileFormValues = Readonly<{
  issuer: SaveFiscalProfileRequest["issuer"]; series: SaveFiscalProfileRequest["series"]; token: string;
}>;

export function toSaveRequest(values: FiscalProfileFormValues, state: Readonly<{ tokenSaved: boolean }>): SaveFiscalProfileRequest {
  const replaces = !state.tokenSaved || values.token.trim() !== "";
  return { issuer: values.issuer, series: values.series, token: replaces ? { kind: "replace", value: values.token } : { kind: "keep" } };
}

// ---- Issuing: the order card, its preview and the issue request. Invoicing contracts are web-only: mobile never reads them. ----

const documentTypeSchema = z.enum(["boleta", "factura"]);
export const previewRequestSchema = z.strictObject({ intent: z.literal("preview"), documentType: documentTypeSchema });
/** The buyer is the form's typed texts; the Peru rules parse them under the order lock. */
export const issueRequestSchema = z.strictObject({
  intent: z.literal("issue"), receiptId: z.uuid(), documentType: documentTypeSchema, buyer: z.record(z.string(), z.string()), expectedDigest: z.string().min(1).max(200),
});
export type IssueRequest = z.infer<typeof issueRequestSchema>;
/** The body of the order's receipt action: the preview the seller sees, then the issue that carries its digest back. */
/** Comprobar ahora: the receipt to check; the order comes from the path. */
export const receiptCheckSchema = z.strictObject({ receiptId: z.uuid() });
export const receiptActionSchema = z.discriminatedUnion("intent", [previewRequestSchema, issueRequestSchema]);

const amount = z.number();
const lineSchema = z.strictObject({ description: z.string(), unit: z.enum(["product", "service"]), quantity: z.number(), unitPrice: amount, total: amount, base: amount, igv: amount });
const totalsSchema = z.strictObject({ taxable: amount, igv: amount, total: amount });
export const receiptPreviewSchema = z.strictObject({
  documentType: documentTypeSchema, series: z.string(), issueDate: z.string(), lines: z.array(lineSchema), totals: totalsSchema, buyerRequiredAbove: amount, digest: z.string(),
});
export type ReceiptPreviewJson = z.infer<typeof receiptPreviewSchema>;
