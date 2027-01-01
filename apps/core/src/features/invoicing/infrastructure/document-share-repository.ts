import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { CompanyId } from "@shared/identity";
import type { DocumentShare } from "@core/src/features/invoicing/domain/document-share";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** The link of a document, or null when Yoyos did not issue it by itself. */
export async function findDocumentShare(saleDocumentId: SaleDocumentId): Promise<Result<DocumentShare | null, PersistenceError>> {
  const companyId = getCompanyId();
  try {
    return ok(await prisma.saleDocumentShare.findFirst({ where: { companyId, saleDocumentId }, select: { id: true, handedOverAt: true } }));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_document_share", companyId, saleDocumentId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_find_document_share");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the document link" });
  }
}

/** Written once: a second hand over keeps the first time. */
export async function markDocumentShareHandedOver(saleDocumentId: SaleDocumentId, at: Date): Promise<Result<null, PersistenceError>> {
  const companyId = getCompanyId();
  try {
    await prisma.saleDocumentShare.updateMany({ where: { companyId, saleDocumentId, handedOverAt: null }, data: { handedOverAt: at } });
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_document_share", companyId, saleDocumentId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_document_share");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the document link" });
  }
}

/** Which document a link opens, read outside any company through a `SECURITY DEFINER` function. The link's id is never logged. */
export async function findDocumentOfShare(shareId: string): Promise<Result<Readonly<{ companyId: CompanyId; saleDocumentId: SaleDocumentId }> | null, PersistenceError>> {
  try {
    const rows = await systemPrisma.$queryRaw<Array<{ companyId: string; saleDocumentId: string }>>`SELECT "companyId", "saleDocumentId" FROM public.sale_document_of_share(${shareId}::uuid)`;
    const row = rows[0];
    return ok(row ? { companyId: row.companyId as CompanyId, saleDocumentId: row.saleDocumentId as SaleDocumentId } : null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    // The driver's error may carry the query's values: only the code is logged.
    log.error({ event: "unable_to_find_shared_document", errorCode: "PERSISTENCE_UNAVAILABLE" }, "unable_to_find_shared_document");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the document link" });
  }
}

/** The public link of a document Yoyos issued. Its id is random: the document's own id is in logs and URLs, so it cannot be the credential. */
export async function insertDocumentShare(saleDocumentId: SaleDocumentId): Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  const companyId = getCompanyId();
  try {
    await prisma.saleDocumentShare.create({ data: { companyId, id: randomUUID(), saleDocumentId } });
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_save_document_share", companyId, saleDocumentId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_save_document_share");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the document link" });
  }
}
