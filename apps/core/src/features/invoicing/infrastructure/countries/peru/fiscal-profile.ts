import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { peruPlaces } from "@shared/countries/peru/places";
import { parseDocumentNumber, type DistrictCode, type EstablishmentCode, type TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";
import type { FieldRule, InvalidFiscalProfile, ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import { isTaxId } from "@core/src/features/invoicing/infrastructure/countries/peru/buyer";
import { maxDocumentNumber, parseSeries } from "@core/src/features/invoicing/infrastructure/countries/peru/series";

/** `message` carries the rule: the form shows the text of its field and rule. */
const required = { error: "required" } as const;
const text = (max: number) => z.string(required).trim().min(1, "required").max(max, "format");
const series = (kind: TaxDocumentKind) => z.string(required).trim().toUpperCase().min(1, "required").transform((value, ctx) => {
  const parsed = parseSeries(kind, value);
  if (parsed.success) return parsed.data;
  ctx.addIssue({ code: "custom", message: "format" });
  return z.NEVER;
});
const nextNumber = z.string(required).trim().min(1, "required").regex(/^[0-9]{1,8}$/, "format").transform((value, ctx) => {
  const parsed = parseDocumentNumber(Number(value));
  if (parsed.success && parsed.data <= maxDocumentNumber) return parsed.data;
  ctx.addIssue({ code: "custom", message: "format" });
  return z.NEVER;
});

const issuer = z.object({
  taxId: z.string(required).trim().min(1, "required").refine(isTaxId, "format"),
  legalName: text(200),
  tradeName: z.string().trim().max(200, "format").transform((value) => value || null).nullish().transform((value) => value ?? null),
  address: text(200),
  districtCode: z.string(required).trim().min(1, "required").refine((value) => peruPlaces.parseDistrictCode(value).success, "format")
    .transform((value) => value as DistrictCode),
  establishmentCode: z.string(required).trim().min(1, "required").regex(/^[0-9]{4}$/, "format").transform((value) => value as EstablishmentCode),
});

/** The issuer and series of a fiscal profile, as typed in the form: texts in, validated values out. */
export const fiscalProfileSchema = z.object({
  issuer,
  series: z.object({
    consumer: z.object({ series: series("consumer"), nextNumber }),
    business: z.object({ series: series("business"), nextNumber }),
  }),
});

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
