import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parsePeruDistrictCode, type PeruDistrictCode } from "@shared/peru-geography";
import { parseReceiptNumber, parseSeries, type DocumentType, type EstablishmentCode, type ReceiptNumber } from "@core/src/features/invoicing/domain/receipt";
import { isTaxId } from "@core/src/features/invoicing/domain/peru/buyer";

/** Exists only in the save input: no read model, domain state or log carries it. */
export type ProviderToken = string & { readonly __brand: "ProviderToken" };

/** The token as stored: opaque bytes that only `token-seal.ts` can make or open. */
export type SealedToken = Uint8Array<ArrayBuffer> & { readonly __brand: "SealedToken" };
export type TokenSealUnavailable = Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>;

export type FieldRule = "required" | "format";
export type FieldIssue = Readonly<{ field: string; rule: FieldRule }> | Readonly<{ field: string; rule: "not_above_last_used"; lastUsed: number }>;
export type InvalidFiscalProfile = Readonly<{ code: "INVALID_FISCAL_PROFILE"; message: string; issues: readonly FieldIssue[] }>;
export type NotAboveLastUsed = Readonly<{ rule: "not_above_last_used"; lastUsed: number; message: string }>;

/** `message` carries the rule: the form shows the text of its field and rule. */
const required = { error: "required" } as const;
const text = (max: number) => z.string(required).trim().min(1, "required").max(max, "format");
const series = (documentType: DocumentType) => z.string(required).trim().toUpperCase().min(1, "required").transform((value, ctx) => {
  const parsed = parseSeries(documentType, value);
  if (parsed.success) return parsed.data;
  ctx.addIssue({ code: "custom", message: "format" });
  return z.NEVER;
});
const nextNumber = z.string(required).trim().min(1, "required").regex(/^[0-9]{1,8}$/, "format").transform((value, ctx) => {
  const parsed = parseReceiptNumber(Number(value));
  if (parsed.success) return parsed.data;
  ctx.addIssue({ code: "custom", message: "format" });
  return z.NEVER;
});

const issuer = z.object({
  taxId: z.string(required).trim().min(1, "required").refine(isTaxId, "format"),
  legalName: text(200),
  tradeName: z.string().trim().max(200, "format").transform((value) => value || null).nullish().transform((value) => value ?? null),
  address: text(200),
  districtCode: z.string(required).trim().min(1, "required").refine((value) => parsePeruDistrictCode(value).success, "format")
    .transform((value) => value as PeruDistrictCode),
  establishmentCode: z.string(required).trim().min(1, "required").regex(/^[0-9]{4}$/, "format").transform((value) => value as EstablishmentCode),
});

/** The issuer and series of a fiscal profile, as typed in the form: texts in, validated values out. */
export const fiscalProfileSchema = z.object({
  issuer,
  series: z.object({
    boleta: z.object({ series: series("boleta"), nextNumber }),
    factura: z.object({ series: series("factura"), nextNumber }),
  }),
});
export type FiscalProfileInput = z.input<typeof fiscalProfileSchema>;
export type ValidFiscalProfile = z.output<typeof fiscalProfileSchema>;
export type FiscalProfileView = ValidFiscalProfile & Readonly<{ tokenSaved: true }>;

export const providerTokenSchema = z.string(required).trim().min(1, "required").max(500, "format").transform((value) => value as ProviderToken);

function issuesOf(error: z.ZodError): Readonly<{ field: string; rule: FieldRule }>[] {
  const byField = new Map<string, Readonly<{ field: string; rule: FieldRule }>>();
  for (const issue of error.issues) {
    const field = issue.path.join(".");
    if (!byField.has(field)) byField.set(field, { field, rule: issue.message === "required" ? "required" : "format" });
  }
  return [...byField.values()];
}

export function parseFiscalProfile(input: unknown): Result<ValidFiscalProfile, InvalidFiscalProfile> {
  const parsed = fiscalProfileSchema.safeParse(input);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid fiscal profile", issues: issuesOf(parsed.error) });
}

export function parseProviderToken(value: unknown): Result<ProviderToken, InvalidFiscalProfile> {
  const parsed = providerTokenSchema.safeParse(value);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid provider token", issues: issuesOf(parsed.error).map(({ rule }) => ({ field: "token", rule })) });
}

/** A series keeps numbering after the last attempt made with it; one never used accepts any number. */
export function checkNextNumber(next: number, lastUsed: number | null): Result<ReceiptNumber, NotAboveLastUsed> {
  return lastUsed !== null && next <= lastUsed
    ? err({ rule: "not_above_last_used", lastUsed, message: "The next number is not above the last one used" })
    : ok(next as ReceiptNumber);
}
