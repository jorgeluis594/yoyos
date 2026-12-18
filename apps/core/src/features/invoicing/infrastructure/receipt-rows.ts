import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import { currencies, isCurrency, type Currency, type Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import {
  buyerDocumentTypes, pdfSources, receiptKinds, type EstablishmentCode, type ProviderRecord, type Receipt, type ReceiptBuyer, type ReceiptDocument, type ReceiptId, type ReceiptNumber, type ReceiptTotals, type Series,
  type TaxAuthorityAnswer, type TaxId,
} from "@core/src/features/invoicing/domain/receipt";
import type { InvalidStoredData } from "@core/src/features/invoicing/application/seller-access";

const moneySchema = z.strictObject({ amount: z.number(), currency: z.enum(currencies) });
const buyerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("anonymous") }),
  z.strictObject({ kind: z.literal("person"), document: z.strictObject({ type: z.enum(buyerDocumentTypes), number: z.string() }), name: z.string() }),
  z.strictObject({ kind: z.literal("business"), taxId: z.string(), legalName: z.string(), address: z.string().nullable() }),
]);
const lineSchema = z.strictObject({
  description: z.string(), unit: z.enum(["product", "service"]), quantity: z.number(), unitPrice: moneySchema, total: moneySchema, base: moneySchema, tax: moneySchema, code: z.string().nullable(),
});
const totalsSchema = z.strictObject({ taxable: moneySchema, tax: moneySchema, total: moneySchema });
/** Strict schema of `ElectronicReceipt.document`, on write and on read. */
export const documentSchema = z.strictObject({
  receiptKind: z.enum(receiptKinds), series: z.string(), number: z.number().int(), issuedOn: z.string(),
  issuer: z.strictObject({ taxId: z.string(), legalName: z.string(), tradeName: z.string().nullable(), address: z.string(), establishmentCode: z.string() }),
  buyer: buyerSchema, lines: z.array(lineSchema), totals: totalsSchema, currency: z.enum(currencies), payment: z.literal("cash"),
});
/** Strict schema of `ElectronicReceipt.provider`. */
export const providerSchema = z.strictObject({
  filename: z.string(), hash: z.string(), qr: z.string(), amountInWords: z.string().nullable(),
  files: z.strictObject({ pdf: z.string().nullable(), xml: z.string().nullable(), cdr: z.string().nullable() }),
});

export const documentJson = (document: ReceiptDocument): Prisma.InputJsonValue => documentSchema.parse(document);
export const providerJson = (provider: ProviderRecord | null): Prisma.InputJsonValue | typeof Prisma.DbNull => provider === null ? Prisma.DbNull : providerSchema.parse(provider);

export type ReceiptRow = Prisma.ElectronicReceiptGetPayload<Record<string, never>>;

const invalid = (message: string): Result<never, InvalidStoredData> => err({ code: "INVALID_STORED_DATA", message });
const moneyOf = (value: Prisma.Decimal | number | string, currency: Currency): Money => ({ amount: Number(value), currency });
export function totalsOf(row: Readonly<{ taxableAmount: unknown; taxAmount: unknown; totalAmount: unknown }>, currency: Currency): ReceiptTotals {
  return { taxable: moneyOf(row.taxableAmount as number, currency), tax: moneyOf(row.taxAmount as number, currency), total: moneyOf(row.totalAmount as number, currency) };
}

const answerKinds = ["pending", "accepted", "voided"] as const;

/** The tax authority's answer on an issued receipt, from the stored status; a rejection is never stored as an answer. The code and text are opaque. */
export function taxAuthorityOf(status: string | null, code: string | null, description: string | null): TaxAuthorityAnswer | null {
  const kind = answerKinds.find((candidate) => candidate === status);
  return kind === undefined ? null : { kind, code, description: description ?? "" };
}

type Columns = Readonly<{
  id: string; companyId: string; orderId: string; receiptKind: string; series: string; number: bigint | number; status: string; requestedAt: Date;
  issuedAt: Date | null; unconfirmedAt: Date | null; rejectedAt: Date | null; amountsCheck: string | null; nextCheckAt: Date | null; xmlStoredAt: Date | null;
  lastSentAt: Date | null; overdueLoggedAt: Date | null; pdfSource: string;
  provider: unknown; taxAuthorityStatus: string | null; taxAuthorityCode: string | null; taxAuthorityDescription: string | null; rejectionReason: string | null; providerMessage: string | null;
  taxableAmount: unknown; taxAmount: unknown; totalAmount: unknown; currency: string;
}>;

export const rejectionReasons = ["provider_rejected", "duplicate_number", "tax_authority_rejected", "not_registered"] as const;
const reasons = rejectionReasons;
const checks = ["matches", "tax_adjusted", "total_differs"] as const;

/** Validates a stored row; anything that does not fit its status is invalid stored data, never a guess. */
export function receiptFromRow(row: Columns): Result<Receipt, InvalidStoredData> {
  const receiptKind = receiptKinds.find((candidate) => candidate === row.receiptKind);
  const currency = isCurrency(row.currency) ? row.currency : null;
  const amountsCheck = row.amountsCheck === null ? null : checks.find((check) => check === row.amountsCheck) ?? "invalid";
  const pdfSource = pdfSources.find((candidate) => candidate === row.pdfSource);
  if (!receiptKind || !currency || amountsCheck === "invalid" || !pdfSource) return invalid("Invalid stored receipt");
  const base = { id: row.id as ReceiptId, companyId: row.companyId as CompanyId, orderId: row.orderId as OrderId, receiptKind, series: row.series as Series, number: Number(row.number) as ReceiptNumber,
    requestedAt: row.requestedAt, totals: totalsOf(row, currency), amountsCheck, nextCheckAt: row.nextCheckAt,
    lastSentAt: row.lastSentAt, overdueLoggedAt: row.overdueLoggedAt, pdfSource };
  switch (row.status) {
    case "queued": return ok({ ...base, status: "queued" });
    case "unconfirmed": return row.unconfirmedAt ? ok({ ...base, status: "unconfirmed", unconfirmedAt: row.unconfirmedAt }) : invalid("Invalid stored receipt");
    case "issued": {
      const provider = providerSchema.safeParse(row.provider);
      const taxAuthority = taxAuthorityOf(row.taxAuthorityStatus, row.taxAuthorityCode, row.taxAuthorityDescription);
      return row.issuedAt && provider.success && taxAuthority ? ok({ ...base, status: "issued", issuedAt: row.issuedAt, provider: provider.data, taxAuthority, xmlStoredAt: row.xmlStoredAt }) : invalid("Invalid stored receipt");
    }
    case "rejected": {
      const reason = reasons.find((candidate) => candidate === row.rejectionReason);
      const provider = row.provider === null ? ok(null) : providerSchema.safeParse(row.provider);
      if (!row.rejectedAt || !reason || (provider.success === false)) return invalid("Invalid stored receipt");
      return ok({ ...base, status: "rejected", rejectedAt: row.rejectedAt, issuedAt: row.issuedAt, reason, providerMessage: row.providerMessage, provider: "data" in provider ? provider.data : null });
    }
    default: return invalid("Invalid stored receipt");
  }
}

export function documentFromJson(value: unknown): Result<ReceiptDocument, InvalidStoredData> {
  const parsed = documentSchema.safeParse(value);
  if (!parsed.success) return invalid("Invalid stored receipt document");
  const document = parsed.data;
  return ok({ ...document, series: document.series as Series, number: document.number as ReceiptNumber,
    issuer: { taxId: document.issuer.taxId as TaxId, legalName: document.issuer.legalName, tradeName: document.issuer.tradeName, address: document.issuer.address,
      establishmentCode: document.issuer.establishmentCode as EstablishmentCode },
    buyer: document.buyer as ReceiptBuyer });
}

/** The mutable columns of `receipt`, written by every outcome. `issuedAt` and `unconfirmedAt` are set only with their status, so a tax authority rejection keeps the issue date. */
export function outcomeColumns(receipt: Receipt) {
  const taxAuthority = receipt.status === "issued" ? { taxAuthorityStatus: receipt.taxAuthority.kind, taxAuthorityCode: receipt.taxAuthority.code, taxAuthorityDescription: receipt.taxAuthority.description } : {};
  return {
    status: receipt.status, nextCheckAt: receipt.nextCheckAt, checkClaimedUntil: null, lastSentAt: receipt.lastSentAt, overdueLoggedAt: receipt.overdueLoggedAt, amountsCheck: receipt.amountsCheck,
    taxableAmount: receipt.totals.taxable.amount, taxAmount: receipt.totals.tax.amount, totalAmount: receipt.totals.total.amount,
    ...receipt.status === "issued" ? { issuedAt: receipt.issuedAt, provider: providerJson(receipt.provider), xmlStoredAt: receipt.xmlStoredAt } : {},
    ...receipt.status === "unconfirmed" ? { unconfirmedAt: receipt.unconfirmedAt } : {},
    ...receipt.status === "rejected" ? { rejectedAt: receipt.rejectedAt, rejectionReason: receipt.reason, providerMessage: receipt.providerMessage, provider: providerJson(receipt.provider) } : {},
    ...taxAuthority,
  };
}

export function buyerFromJson(value: unknown): Result<ReceiptBuyer, InvalidStoredData> {
  const parsed = buyerSchema.safeParse(value);
  return parsed.success ? ok(parsed.data as ReceiptBuyer) : invalid("Invalid stored receipt buyer");
}
