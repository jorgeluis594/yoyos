import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { isCountry, type Country } from "@shared/country";
import type { SaleDocumentId, TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";
import { stampOf, type DrawSaleDocumentPdf } from "@core/src/features/invoicing/application/download-sale-document-file";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import type { TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

export type OpenSharedDocumentError = PersistenceUnavailable | InvalidStoredData
  | Readonly<{ code: "SHARED_DOCUMENT_NOT_FOUND"; message: string }>
  | Readonly<{ code: "SHARED_DOCUMENT_WITHDRAWN" | "PDF_RENDER_FAILED"; message: string; kind: TaxDocumentKind; country: Country }>;

export type SharedDocumentFile = Readonly<{ filename: string; body: Uint8Array }>;

export type OpenSharedDocumentDeps = Readonly<{
  /** Read outside any company: the link's id is all the caller has. */
  findDocumentOfShare: (shareId: string) => Promise<Result<Readonly<{ companyId: CompanyId; saleDocumentId: SaleDocumentId }> | null, PersistenceUnavailable>>;
  withTenant: <T>(companyId: CompanyId, work: () => Promise<T>) => Promise<T>;
  findCompanyCountry: () => Promise<Result<string | null, PersistenceUnavailable>>;
  findTaxSubmission: (saleDocumentId: SaleDocumentId) => Promise<Result<TaxSubmissionWithDocument | null, PersistenceUnavailable | InvalidStoredData>>;
  drawerOf: (country: string) => DrawSaleDocumentPdf | null;
  log: InvoicingLog;
  clock: () => Date;
}>;

/** The PDF behind a public link. A document that was rejected or voided is no longer given. The link's id and the buyer's data are never logged. */
export async function openSharedDocument(input: Readonly<{ shareId: string }>, deps: OpenSharedDocumentDeps): Promise<Result<SharedDocumentFile, OpenSharedDocumentError>> {
  const startedAt = deps.clock().getTime();
  const share = await deps.findDocumentOfShare(input.shareId);
  if (!share.success) return share;
  if (!share.data) return notFound();
  const { companyId, saleDocumentId } = share.data;
  return deps.withTenant(companyId, async () => {
    const opened = await draw(companyId, saleDocumentId, deps);
    deps.log.info({ event: "shared_document_opened", companyId, saleDocumentId, result: opened.success ? "ok" : opened.error.code,
      durationMs: deps.clock().getTime() - startedAt }, "shared_document_opened");
    return opened;
  });
}

const notFound = () => err({ code: "SHARED_DOCUMENT_NOT_FOUND" as const, message: "There is no such document" });

async function draw(companyId: CompanyId, saleDocumentId: SaleDocumentId, deps: OpenSharedDocumentDeps): Promise<Result<SharedDocumentFile, OpenSharedDocumentError>> {
  const country = await deps.findCompanyCountry();
  if (!country.success) return country;
  const companyCountry = country.data;
  const found = await deps.findTaxSubmission(saleDocumentId);
  if (!found.success) return found;
  if (!found.data || companyCountry === null || !isCountry(companyCountry)) return notFound();
  const { submission, document } = found.data;
  const voided = submission.status === "issued" && submission.taxAuthority?.kind === "voided";
  if (submission.status === "rejected" || voided)
    return err({ code: "SHARED_DOCUMENT_WITHDRAWN", message: "The document is no longer valid", kind: submission.document.kind, country: companyCountry });
  const unrendered = () => err({ code: "PDF_RENDER_FAILED" as const, message: "The document cannot be drawn", kind: submission.document.kind, country: companyCountry });
  const drawPdf = deps.drawerOf(companyCountry);
  if (!drawPdf) return unrendered();
  const drawn = await drawPdf({ document, totals: submission.document.totals, stamp: stampOf(submission) });
  if (drawn.success) return ok({ filename: `${submission.document.series}-${submission.document.number}.pdf`, body: drawn.data });
  deps.log.error({ event: "sale_document_pdf_failed", companyId, saleDocumentId, kind: submission.document.kind, errorCode: drawn.error.code, reason: drawn.error.message }, "sale_document_pdf_failed");
  return unrendered();
}
