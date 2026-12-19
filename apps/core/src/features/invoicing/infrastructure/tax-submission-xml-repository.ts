import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { IssuedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import type { TaxTotals, SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

function failure(operation: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "tax_submission_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "tax_submission_store_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to store the submission XML" });
}

/**
 * The XML is a fiscal record: inserted once and never replaced. In one short transaction the copy is inserted (`ON CONFLICT DO NOTHING`) and, only when it
 * was inserted, the submission takes its `xmlStoredAt` and amounts check and the document its reconciled base and IGV. The next check is written, also when the copy already existed (so a submission never stays due for a copy it has), only if the submission is still issued with the tax authority answer it was computed from.
 */
export async function saveTaxSubmissionXml(stored: Readonly<{ submission: IssuedTaxSubmission; totals: TaxTotals; xml: string; sha256: string; byteSize: number; fetchedAt: Date }>): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  const { submission } = stored;
  try {
    return await withinTransaction(async () => {
      const inserted = await prisma.$queryRaw<Array<{ saleDocumentId: string }>>(Prisma.sql`INSERT INTO "TaxSubmissionXml" ("companyId", "saleDocumentId", content, sha256, "byteSize", "fetchedAt")
        VALUES (${companyId}::uuid, ${submission.saleDocumentId}::uuid, ${stored.xml}, ${stored.sha256}, ${stored.byteSize}, ${stored.fetchedAt}) ON CONFLICT DO NOTHING RETURNING "saleDocumentId"`);
      // The facts of the signed document that now exists: only the insert that wins writes them, the submission's check and the document's amounts together.
      if (inserted.length > 0) {
        await prisma.taxSubmission.updateMany({ where: { saleDocumentId: submission.saleDocumentId, companyId }, data: { xmlStoredAt: submission.xmlStoredAt, amountsCheck: submission.amountsCheck } });
        await prisma.saleDocument.updateMany({ where: { id: submission.saleDocumentId, companyId },
          data: { taxableAmount: stored.totals.taxable.amount, taxAmount: stored.totals.tax.amount, totalAmount: stored.totals.total.amount } });
      }
      // The schedule was computed from the state read before the fetch: it applies only while the submission is still in that state, so a concurrent check's tax authority answer keeps its own.
      await prisma.taxSubmission.updateMany({ where: { saleDocumentId: submission.saleDocumentId, companyId, status: "issued", taxAuthorityStatus: submission.taxAuthority.kind, taxAuthorityCode: submission.taxAuthority.code }, data: { nextCheckAt: submission.nextCheckAt } });
      return ok(null);
    }, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 });
  } catch (cause) {
    return failure("save_xml", companyId, cause);
  }
}

export async function findTaxSubmissionXml(saleDocumentId: SaleDocumentId): Promise<Result<string | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.taxSubmissionXml.findFirst({ where: { saleDocumentId, companyId }, select: { content: true } });
    return ok(row?.content ?? null);
  } catch (cause) {
    return failure("find_xml", companyId, cause);
  }
}
