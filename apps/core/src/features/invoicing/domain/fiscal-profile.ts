import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DistrictCode, EstablishmentCode, ReceiptKind, ReceiptNumber, Series, TaxId } from "@core/src/features/invoicing/domain/receipt";

/** Exists only in the save input: no read model, domain state or log carries it. */
export type ProviderToken = string & { readonly __brand: "ProviderToken" };

/** The token as stored: opaque bytes that only `token-seal.ts` can make or open. */
export type SealedToken = Uint8Array<ArrayBuffer> & { readonly __brand: "SealedToken" };
export type TokenSealUnavailable = Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>;

export type FieldRule = "required" | "format";
export type FieldIssue = Readonly<{ field: string; rule: FieldRule }> | Readonly<{ field: string; rule: "not_above_last_used"; lastUsed: number }>;
export type InvalidFiscalProfile = Readonly<{ code: "INVALID_FISCAL_PROFILE"; message: string; issues: readonly FieldIssue[] }>;
export type NotAboveLastUsed = Readonly<{ rule: "not_above_last_used"; lastUsed: number; message: string }>;

/** The issuer and series of a fiscal profile once a country's rules accepted them. */
export type ValidFiscalProfile = Readonly<{
  issuer: Readonly<{ taxId: TaxId; legalName: string; tradeName: string | null; address: string; districtCode: DistrictCode; establishmentCode: EstablishmentCode }>;
  series: Readonly<Record<ReceiptKind, Readonly<{ series: Series; nextNumber: ReceiptNumber }>>>;
}>;
export type FiscalProfileView = ValidFiscalProfile & Readonly<{ tokenSaved: true }>;

/** What the seller typed: the texts, not yet checked by any country's rules. */
export type FiscalProfileInput = Readonly<{
  issuer: Readonly<Record<"taxId" | "legalName" | "address" | "districtCode" | "establishmentCode", string> & { tradeName: string | null }>;
  series: Readonly<Record<ReceiptKind, Readonly<{ series: string; nextNumber: string }>>>;
}>;

const required = (value: string) => value.trim() === "";

/** A token is any text the provider accepts: present and at most 500 characters. */
export function parseProviderToken(value: unknown): Result<ProviderToken, InvalidFiscalProfile> {
  const text = typeof value === "string" ? value.trim() : "";
  if (required(text)) return err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid provider token", issues: [{ field: "token", rule: "required" }] });
  if (text.length > 500) return err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid provider token", issues: [{ field: "token", rule: "format" }] });
  return ok(text as ProviderToken);
}

/** A series keeps numbering after the last attempt made with it; one never used accepts any number. */
export function checkNextNumber(next: number, lastUsed: number | null): Result<ReceiptNumber, NotAboveLastUsed> {
  return lastUsed !== null && next <= lastUsed
    ? err({ rule: "not_above_last_used", lastUsed, message: "The next number is not above the last one used" })
    : ok(next as ReceiptNumber);
}
