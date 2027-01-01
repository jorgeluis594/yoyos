import { z } from "zod";
import { taxDocumentKinds } from "@core/src/features/invoicing/domain/sale-document";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";

const issuerRequest = z.strictObject({ taxId: z.string(), legalName: z.string(), tradeName: z.string(), address: z.string(), districtCode: z.string(), establishmentCode: z.string() });
const seriesRequest = z.strictObject({ series: z.string(), nextNumber: z.string() });

/** What the browser sends: the typed texts. There is no provider credential: the business is set up at the provider by Yoyos. */
export const saveFiscalProfileRequestSchema = z.strictObject({
  intent: z.literal("profile"),
  issuer: issuerRequest,
  series: z.strictObject({ consumer: seriesRequest, business: seriesRequest }),
});
export type SaveFiscalProfileRequest = z.infer<typeof saveFiscalProfileRequestSchema>;
/** The sales note series card: its own request on the same route, because it does not depend on the business data. */
export const saveSalesNoteSeriesRequestSchema = z.strictObject({ intent: z.literal("sales_note_series"), series: z.string(), nextNumber: z.string() });
export type SaveSalesNoteSeriesRequest = z.infer<typeof saveSalesNoteSeriesRequestSchema>;
/** The switch «issue on delivery», which applies when touched. */
export const changeAutomaticIssueRequestSchema = z.strictObject({ intent: z.literal("automatic_issue"), on: z.boolean() });
/** The settings action takes either form or the switch, told apart by `intent`. */
export const settingsActionRequestSchema = z.discriminatedUnion("intent", [saveFiscalProfileRequestSchema, saveSalesNoteSeriesRequestSchema, changeAutomaticIssueRequestSchema]);

const viewSchema = z.strictObject({
  issuer: z.strictObject({ taxId: z.string(), legalName: z.string(), tradeName: z.string().nullable(), address: z.string(), districtCode: z.string(), establishmentCode: z.string() }),
  series: z.strictObject({ consumer: z.strictObject({ series: z.string(), nextNumber: z.number() }), business: z.strictObject({ series: z.string(), nextNumber: z.number() }) }),
  connected: z.boolean(),
});
/** The profile as the page reads it: `connected` says whether the business is set up at the provider. */
export const fiscalProfileResponseSchema = z.strictObject({
  profile: viewSchema.nullable(),
  /** The sales note series: the stored one, or the country's default with number 1. */
  salesNoteSeries: z.strictObject({ series: z.string(), nextNumber: z.number() }),
});
export type FiscalProfileResponse = z.infer<typeof fiscalProfileResponseSchema>;

export function toFiscalProfileResponse(profile: FiscalProfileView | null, salesNoteSeries: Readonly<{ series: string; nextNumber: number }>): FiscalProfileResponse {
  return fiscalProfileResponseSchema.parse({ profile: profile && { issuer: profile.issuer, series: profile.series, connected: profile.connected }, salesNoteSeries });
}

/**
 * The form checks only what needs no country rules: that each field is filled and not too long. The formats (tax id, series, district, establishment code, next number)
 * are the server's to judge, and its issues come back marked on the same fields. `message` is the rule that failed (`required`, `format`).
 */
const filled = z.string().trim().min(1, "required");
const filledUpTo = (max: number) => filled.max(max, "format");
const seriesForm = z.object({ series: filled, nextNumber: filled });
export const fiscalProfileFormSchema = z.object({
  issuer: z.object({ taxId: filled, legalName: filledUpTo(200), tradeName: z.string().trim().max(200, "format"), address: filledUpTo(200), districtCode: filled, establishmentCode: filled }),
  series: z.object({ consumer: seriesForm, business: seriesForm }),
});
export type FiscalProfileFormValues = Readonly<{ issuer: SaveFiscalProfileRequest["issuer"]; series: SaveFiscalProfileRequest["series"] }>;

export const toSaveRequest = (values: FiscalProfileFormValues): SaveFiscalProfileRequest => ({ intent: "profile", issuer: values.issuer, series: values.series });

/** The sales note card checks only that both fields are filled; the format of the series and the number are the server's to judge. */
export const salesNoteSeriesFormSchema = z.object({ series: filled, nextNumber: filled });
export type SalesNoteSeriesFormValues = Readonly<{ series: string; nextNumber: string }>;

// ---- Issuing: the order card, its preview and the issue request. Invoicing contracts are web-only: mobile never reads them. ----

const taxDocumentKindSchema = z.enum(taxDocumentKinds);
export const previewRequestSchema = z.strictObject({ intent: z.literal("preview"), kind: taxDocumentKindSchema });
/** The buyer is the form's typed texts; the country's rules parse them under the order lock. */
export const issueRequestSchema = z.strictObject({
  intent: z.literal("issue"), saleDocumentId: z.uuid(), kind: taxDocumentKindSchema, buyer: z.record(z.string(), z.string()), expectedDigest: z.string().min(1).max(200),
});
export type IssueRequest = z.infer<typeof issueRequestSchema>;
/** The body of the order's tax document action: the preview the seller sees, then the issue that carries its digest back. */
/** Comprobar ahora: the tax document to check; the order comes from the path. */
export const saleDocumentCheckSchema = z.strictObject({ saleDocumentId: z.uuid() });
export const saleDocumentActionSchema = z.discriminatedUnion("intent", [previewRequestSchema, issueRequestSchema]);

const amount = z.number();
const lineSchema = z.strictObject({ description: z.string(), unit: z.enum(["product", "service"]), quantity: z.number(), unitPrice: amount, total: amount, base: amount, tax: amount,
  productDiscount: amount.optional(), orderDiscountShare: amount.optional() });
const totalsSchema = z.strictObject({ taxable: amount, tax: amount, total: amount });
export const saleDocumentPreviewSchema = z.strictObject({
  kind: taxDocumentKindSchema, series: z.string(), issueDate: z.string(), lines: z.array(lineSchema), totals: totalsSchema, buyerRequiredAbove: amount, digest: z.string(),
});
export type SaleDocumentPreviewJson = z.infer<typeof saleDocumentPreviewSchema>;

// ---- The nota de venta: its own route, its preview and its issue request. ----

export const salesNoteRowSchema = z.strictObject({ id: z.uuid(), series: z.string(), number: z.number().int() });
export type SalesNoteRowJson = z.infer<typeof salesNoteRowSchema>;
/** `customerName` is bounded here only against oversized bodies; the 200-character rule is the domain's. */
export const salesNoteActionSchema = z.discriminatedUnion("intent", [
  z.strictObject({ intent: z.literal("preview") }),
  z.strictObject({ intent: z.literal("issue"), documentId: z.uuid(), customerName: z.string().max(1000), expectedDigest: z.string().min(1).max(200) }),
]);
export type SalesNoteIssueRequest = Omit<Extract<z.infer<typeof salesNoteActionSchema>, { intent: "issue" }>, "intent">;
export const salesNotePreviewSchema = z.strictObject({
  series: z.string(), issueDate: z.string(), total: z.number(), digest: z.string(),
  lines: z.array(z.strictObject({ description: z.string(), quantity: z.number().int(), unitPrice: z.number(), total: z.number(),
    productDiscount: z.number().optional(), orderDiscountShare: z.number().optional() })),
});
export type SalesNotePreviewJson = z.infer<typeof salesNotePreviewSchema>;
/** What issuing answers: the note's row, which the card then shows. */
export const salesNoteIssuedSchema = z.strictObject({ salesNote: salesNoteRowSchema });
