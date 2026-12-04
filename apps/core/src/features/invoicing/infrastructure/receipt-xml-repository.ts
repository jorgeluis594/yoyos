import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { IssuedReceipt, ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

function failure(operation: string, companyId: string, cause: unknown): Result<never, PersistenceUnavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "electronic_receipt_store_failed", operation, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "electronic_receipt_store_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to store the receipt XML" });
}

/**
 * The XML is a fiscal record: inserted once and never replaced. In one short transaction the copy is inserted (`ON CONFLICT DO NOTHING`) and, only when it
 * was inserted, the receipt takes its `xmlStoredAt`, amounts check and reconciled base and IGV. The next check is written, also when the copy already existed (so a receipt never stays due for a copy it has), only if the receipt is still issued with the tax authority answer it was computed from.
 */
export async function saveReceiptXml(stored: Readonly<{ receipt: IssuedReceipt; xml: string; sha256: string; byteSize: number; fetchedAt: Date }>): Promise<Result<null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  const { receipt } = stored;
  try {
    return await withinTransaction(async () => {
      const inserted = await prisma.$queryRaw<Array<{ receiptId: string }>>(Prisma.sql`INSERT INTO "ElectronicReceiptXml" ("companyId", "receiptId", content, sha256, "byteSize", "fetchedAt")
        VALUES (${companyId}::uuid, ${receipt.id}::uuid, ${stored.xml}, ${stored.sha256}, ${stored.byteSize}, ${stored.fetchedAt}) ON CONFLICT DO NOTHING RETURNING "receiptId"`);
      // The facts of the signed document that now exists: only the insert that wins writes them.
      if (inserted.length > 0) {
        await prisma.electronicReceipt.updateMany({ where: { id: receipt.id, companyId }, data: { xmlStoredAt: receipt.xmlStoredAt, amountsCheck: receipt.amountsCheck,
          taxableAmount: receipt.totals.taxable.amount, igvAmount: receipt.totals.igv.amount, totalAmount: receipt.totals.total.amount } });
      }
      // The schedule was computed from the state read before the fetch: it applies only while the receipt is still in that state, so a concurrent check's tax authority answer keeps its own.
      await prisma.electronicReceipt.updateMany({ where: { id: receipt.id, companyId, status: "issued", taxAuthorityStatus: receipt.taxAuthority.kind, taxAuthorityCode: receipt.taxAuthority.code }, data: { nextCheckAt: receipt.nextCheckAt } });
      return ok(null);
    }, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 });
  } catch (cause) {
    return failure("save_xml", companyId, cause);
  }
}

export async function findReceiptXml(receiptId: ReceiptId): Promise<Result<string | null, PersistenceUnavailable>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.electronicReceiptXml.findFirst({ where: { receiptId, companyId }, select: { content: true } });
    return ok(row?.content ?? null);
  } catch (cause) {
    return failure("find_xml", companyId, cause);
  }
}
