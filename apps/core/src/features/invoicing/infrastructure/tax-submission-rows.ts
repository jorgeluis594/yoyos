import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import { isCurrency } from "@shared/money";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import { submissionFailureReasons, type ProviderRecord, type SubmittedDocument, type TaxAuthorityAnswer, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { pdfSources, taxDocumentKinds, type DocumentNumber, type SaleDocumentId, type Series } from "@core/src/features/invoicing/domain/sale-document";
import type { InvalidStoredData } from "@core/src/features/invoicing/application/seller-access";
import { totalsOf } from "@core/src/features/invoicing/infrastructure/sale-document-rows";

/** Strict schema of `TaxSubmission.provider`. */
export const providerSchema = z.strictObject({
  filename: z.string(), hash: z.string(), qr: z.string(), amountInWords: z.string().nullable(),
  files: z.strictObject({ pdf: z.string().nullable(), xml: z.string().nullable(), cdr: z.string().nullable() }),
});
export const providerJson = (provider: ProviderRecord | null): Prisma.InputJsonValue | typeof Prisma.DbNull => provider === null ? Prisma.DbNull : providerSchema.parse(provider);

const invalid = (message: string): Result<never, InvalidStoredData> => err({ code: "INVALID_STORED_DATA", message });
const answerKinds = ["pending", "accepted", "voided"] as const;

/** The tax authority's answer on an issued submission, from the stored status; a rejection is never stored as an answer. The code and text are opaque. */
export function taxAuthorityOf(status: string | null, code: string | null, description: string | null): TaxAuthorityAnswer | null {
  const kind = answerKinds.find((candidate) => candidate === status);
  return kind === undefined ? null : { kind, code, description: description ?? "" };
}

/** The joined row of a submission and its document: what every claim, lookup and verdict statement returns (`TaxSubmission s JOIN SaleDocument d`, without `document`). */
export type TaxSubmissionColumns = Readonly<{
  saleDocumentId: string; companyId: string; status: string; issuedAt: Date | null; unconfirmedAt: Date | null; rejectedAt: Date | null; amountsCheck: string | null; nextCheckAt: Date | null;
  xmlStoredAt: Date | null; lastSentAt: Date | null; overdueLoggedAt: Date | null; provider: unknown; taxAuthorityStatus: string | null; taxAuthorityCode: string | null;
  taxAuthorityDescription: string | null; rejectionReason: string | null; providerMessage: string | null; failureReason: string | null;
  orderId: string; kind: string; series: string; number: bigint | number; requestedAt: Date; pdfSource: string; taxableAmount: unknown; taxAmount: unknown; totalAmount: unknown; currency: string;
}>;

/** The submission's columns and the document's columns a send or a check needs; never the document snapshot. Aliases `s` (submission) and `d` (document). */
export const joinedColumns = Prisma.sql`s."saleDocumentId", s."companyId", s.status, s."issuedAt", s."unconfirmedAt", s."rejectedAt", s."amountsCheck", s."nextCheckAt", s."xmlStoredAt", s."lastSentAt",
  s."overdueLoggedAt", s.provider, s."taxAuthorityStatus", s."taxAuthorityCode", s."taxAuthorityDescription", s."rejectionReason", s."providerMessage", s."failureReason",
  d."orderId", d.kind, d.series, d.number, d."requestedAt", d."pdfSource", d."taxableAmount", d."taxAmount", d."totalAmount", d.currency`;

export const rejectionReasons = ["provider_rejected", "duplicate_number", "tax_authority_rejected", "not_registered"] as const;
const checks = ["matches", "tax_adjusted", "total_differs"] as const;

/** Validates a stored joined row; anything that does not fit its status is invalid stored data, never a guess. */
export function taxSubmissionFromRow(row: TaxSubmissionColumns): Result<TaxSubmission, InvalidStoredData> {
  const kind = taxDocumentKinds.find((candidate) => candidate === row.kind);
  const currency = isCurrency(row.currency) ? row.currency : null;
  const amountsCheck = row.amountsCheck === null ? null : checks.find((check) => check === row.amountsCheck) ?? "invalid";
  const pdfSource = pdfSources.find((candidate) => candidate === row.pdfSource);
  const totals = currency ? totalsOf(row, currency) : null;
  const failureReason = row.failureReason === null ? null : submissionFailureReasons.find((reason) => reason === row.failureReason) ?? "invalid";
  if (!kind || !currency || !totals || amountsCheck === "invalid" || !pdfSource || failureReason === "invalid") return invalid("Invalid stored tax submission");
  const document: SubmittedDocument = { id: row.saleDocumentId as SaleDocumentId, orderId: row.orderId as OrderId, kind, series: row.series as Series, number: Number(row.number) as DocumentNumber,
    requestedAt: row.requestedAt, totals, pdfSource };
  const base = { saleDocumentId: row.saleDocumentId as SaleDocumentId, companyId: row.companyId as CompanyId, document, amountsCheck, nextCheckAt: row.nextCheckAt, lastSentAt: row.lastSentAt, overdueLoggedAt: row.overdueLoggedAt, failureReason };
  switch (row.status) {
    case "queued": return ok({ ...base, status: "queued" });
    case "unconfirmed": return row.unconfirmedAt ? ok({ ...base, status: "unconfirmed", unconfirmedAt: row.unconfirmedAt }) : invalid("Invalid stored tax submission");
    case "issued": {
      const provider = providerSchema.safeParse(row.provider);
      const taxAuthority = taxAuthorityOf(row.taxAuthorityStatus, row.taxAuthorityCode, row.taxAuthorityDescription);
      return row.issuedAt && provider.success && taxAuthority ? ok({ ...base, status: "issued", issuedAt: row.issuedAt, provider: provider.data, taxAuthority, xmlStoredAt: row.xmlStoredAt }) : invalid("Invalid stored tax submission");
    }
    case "rejected": {
      const reason = rejectionReasons.find((candidate) => candidate === row.rejectionReason);
      const provider = row.provider === null ? ok(null) : providerSchema.safeParse(row.provider);
      if (!row.rejectedAt || !reason || (provider.success === false)) return invalid("Invalid stored tax submission");
      return ok({ ...base, status: "rejected", rejectedAt: row.rejectedAt, issuedAt: row.issuedAt, reason, providerMessage: row.providerMessage, provider: "data" in provider ? provider.data : null });
    }
    default: return invalid("Invalid stored tax submission");
  }
}

/** The mutable columns of `submission`, written by every outcome. `issuedAt` and `unconfirmedAt` are set only with their status, so a tax authority rejection keeps the issue date. */
export function outcomeColumns(submission: TaxSubmission) {
  const taxAuthority = submission.status === "issued" ? { taxAuthorityStatus: submission.taxAuthority.kind, taxAuthorityCode: submission.taxAuthority.code, taxAuthorityDescription: submission.taxAuthority.description } : {};
  return {
    status: submission.status, nextCheckAt: submission.nextCheckAt, checkClaimedUntil: null, lastSentAt: submission.lastSentAt, overdueLoggedAt: submission.overdueLoggedAt, amountsCheck: submission.amountsCheck, failureReason: submission.failureReason,
    ...submission.status === "issued" ? { issuedAt: submission.issuedAt, provider: providerJson(submission.provider), xmlStoredAt: submission.xmlStoredAt } : {},
    ...submission.status === "unconfirmed" ? { unconfirmedAt: submission.unconfirmedAt } : {},
    ...submission.status === "rejected" ? { rejectedAt: submission.rejectedAt, rejectionReason: submission.reason, providerMessage: submission.providerMessage, provider: providerJson(submission.provider) } : {},
    ...taxAuthority,
  };
}
