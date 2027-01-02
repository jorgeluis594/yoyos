import { map } from "@shared/functional";
import { documentIdOf, type SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import { saleDocumentRepository } from "@core/src/features/invoicing/infrastructure/sale-document-repository";

/** How a boleta or factura is named, for who only holds its id. Null when the company has no such document. Needs the company context. */
export async function findDocumentNumber(saleDocumentId: SaleDocumentId) {
  return map(await saleDocumentRepository.findTaxSubmission(saleDocumentId), (found) =>
    found && { kind: found.document.kind, number: documentIdOf(found.document.series, found.document.number) });
}
