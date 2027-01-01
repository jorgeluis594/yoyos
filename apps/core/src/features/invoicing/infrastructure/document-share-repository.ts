import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";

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
