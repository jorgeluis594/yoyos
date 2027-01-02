import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { orders } from "@core/src/features/orders/composition";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { nextCheckAt } from "@core/src/features/invoicing/domain/tax-submission";
import { type SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { ScheduledJobHandler } from "@core/src/shared/events/application/contracts";
import { downloadSaleDocumentFile, type DownloadSaleDocumentFileInput } from "@core/src/features/invoicing/application/download-sale-document-file";
import { issueSaleDocument, type IssueSaleDocumentDeps, type IssueSaleDocumentInput } from "@core/src/features/invoicing/application/issue-sale-document";
import { issueSalesNote, type IssueSalesNoteDeps, type IssueSalesNoteInput } from "@core/src/features/invoicing/application/issue-sales-note";
import { previewSalesNote, type PreviewSalesNoteInput } from "@core/src/features/invoicing/application/preview-sales-note";
import { runDueTaxSubmissionChecks, type RunDueTaxSubmissionChecksDependencies } from "@core/src/features/invoicing/application/run-due-tax-submission-checks";
import { previewSaleDocument, type PreviewSaleDocumentInput } from "@core/src/features/invoicing/application/preview-sale-document";
import { checkTaxSubmission, type CheckTaxSubmissionDeps } from "@core/src/features/invoicing/application/check-tax-submission";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { readOrderSaleDocuments, readSaleDocumentCard } from "@core/src/features/invoicing/application/read-order-sale-documents";
import { checkVoucher, voucherOptions, type VoucherChoice } from "@core/src/features/invoicing/application/voucher-check";
import { readPrintableDocument } from "@core/src/features/invoicing/application/read-printable-document";
import type { Money } from "@shared/money";
import { invoicingUnavailable, type InvoicingUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import { storeTaxSubmissionXml, type StoreTaxSubmissionXmlDeps } from "@core/src/features/invoicing/application/store-tax-submission-xml";
import { findCompanyFiscalProfile, invoicingCountryOf, printableContentOf, saleDocumentPdfDrawerOf, salesNotePdfDrawerOf } from "@core/src/features/invoicing/composition";
import type { TaxSubmissionProvider } from "@core/src/features/invoicing/application/tax-submission-provider";
import { warnIfTaxSubmissionChecksUnconfigured as warnUnconfigured } from "@core/src/features/invoicing/infrastructure/tax-submission-checks-warning";
import { invoicingEnabled, invoicingEnv } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { clock, createSendTaxSubmissionDeps, limits, provider, taxSubmissionCadence, seconds, sha256Hex, storeXmlDeps } from "@core/src/features/invoicing/tax-submission-composition";
import { claimNextDueTaxSubmission, claimTaxSubmission, deferCheck, listCompaniesWithDueChecks, releaseClaim, saveCheckResult } from "@core/src/features/invoicing/infrastructure/tax-submission-checks-repository";
import { issueTransactionOf } from "@core/src/features/invoicing/issue-transaction";
import { salesNoteRepository } from "@core/src/features/invoicing/infrastructure/sales-note-repository";
import { saleDocumentRepository } from "@core/src/features/invoicing/infrastructure/sale-document-repository";
import { findDocumentSeries, takeNextNumber } from "@core/src/features/invoicing/infrastructure/document-series-repository";
import { createNoteVerdict, type PublishTeamNoticeDue } from "@core/src/features/invoicing/verdict-composition";
import { changeAutomaticIssue, readAutomaticIssue, type ReadAutomaticIssueDeps } from "@core/src/features/invoicing/application/change-automatic-issue";
import { readOrderTaxDocument, type ReadOrderTaxDocumentDeps } from "@core/src/features/invoicing/application/read-order-tax-document";
import { markDocumentHandedOver } from "@core/src/features/invoicing/application/mark-document-handed-over";
import { openSharedDocument } from "@core/src/features/invoicing/application/open-shared-document";
import { findDocumentOfShare, findDocumentShare, markDocumentShareHandedOver } from "@core/src/features/invoicing/infrastructure/document-share-repository";
import { findCompanyCountry } from "@core/src/features/invoicing/infrastructure/fiscal-profile-repository";
import { findDocumentRecipient } from "@core/src/features/orders/tax-document-recipient-composition";
import { findTaxSubmissionXml } from "@core/src/features/invoicing/infrastructure/tax-submission-xml-repository";

type Misconfigured = Readonly<{ code: "INVOICING_MISCONFIGURED"; message: string }>;
const misconfigured = (): Result<never, Misconfigured> => err({ code: "INVOICING_MISCONFIGURED", message: "Electronic invoicing is not configured" });

const issueTransaction: IssueSaleDocumentDeps["transaction"] = issueTransactionOf;

const orderCapabilities = {
  findOrderForSaleDocument: (orderId: OrderId) => orders.findOrderForSaleDocument(orderId),
  setTaxSubmissionLock: orders.setTaxSubmissionLock,
};

const publishTeamNoticeDue: PublishTeamNoticeDue = (name, payload) => applicationEventBus().publishEvent(name, payload);

const issueDeps: IssueSaleDocumentDeps | null = provider && {
  countryOf: invoicingCountryOf, transaction: issueTransaction, ...orderCapabilities, findFiscalProfile: findCompanyFiscalProfile,
  findTaxSubmission: saleDocumentRepository.findTaxSubmission, findOrderTaxDocumentId: saleDocumentRepository.findOrderTaxDocumentId, takeNextNumber, insertQueuedTaxSubmission: saleDocumentRepository.insertQueuedTaxSubmission,
  publishTaxSubmissionQueued: (payload) => applicationEventBus().publishEvent("tax_submission_queued", payload),
  sha256Hex, log, clock,
};

/** A nota de venta needs neither the fiscal profile nor the provider: its wiring never reads `provider`. */
const issueSalesNoteDeps: IssueSalesNoteDeps = {
  countryOf: invoicingCountryOf, transaction: issueTransactionOf, ...orderCapabilities, findSaleDocumentForReplay: salesNoteRepository.findSaleDocumentForReplay,
  findOrderDocumentKinds: salesNoteRepository.findOrderDocumentKinds, findDocumentSeries, takeNextNumber, insertSalesNote: salesNoteRepository.insertSalesNote,
  findFiscalProfile: findCompanyFiscalProfile, sha256Hex, log, clock,
};

/** The check's write transaction: a scheduled check waits at most 1 s on a lock, a manual one (Comprobar ahora) as long as an issue's Tx2. */
const checkTransaction: CheckTaxSubmissionDeps["transaction"] = async (companyId, trigger, work) => {
  const timeouts = trigger === "scheduled" ? { lockTimeoutMs: 1000, statementTimeoutMs: 1000, timeout: 3000 } : { lockTimeoutMs: 2000, statementTimeoutMs: 3000, timeout: 4000 };
  try { return await withTenantIsolation(companyId, () => withinTransaction(work, timeouts)); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "tax_submission_store_failed", operation: `transaction_check_${trigger}`, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "tax_submission_store_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to check the submission" });
  }
};

// Local aliases: TypeScript narrows a local constant inside the closures below, not an imported binding.
const xmlDeps: StoreTaxSubmissionXmlDeps | null = storeXmlDeps;
const checkDeps: CheckTaxSubmissionDeps | null = provider && xmlDeps && {
  countryOf: invoicingCountryOf, transaction: checkTransaction, claimTaxSubmission, findTaxSubmission: saleDocumentRepository.findTaxSubmission,
  lockOrderTaxSubmissionLock: orders.lockOrderTaxSubmissionLock, setTaxSubmissionLock: orders.setTaxSubmissionLock,
  saveCheckResult, deferCheck, releaseClaim, noteVerdict: createNoteVerdict(orders, publishTeamNoticeDue), lookupTaxSubmission: provider.lookup, storeTaxSubmissionXml: (submission, trigger, signal) => storeTaxSubmissionXml(submission, trigger, signal, xmlDeps),
  signalAfter: (ms) => AbortSignal.timeout(ms), cadence: taxSubmissionCadence, log, clock,
  limits: { claimLeaseMs: seconds(limits.claimLeaseSeconds), lookupTimeoutMs: limits.lookupTimeoutMs, xmlFetchTimeoutMs: limits.xmlFetchTimeoutMs,
    notFoundGraceMs: seconds(limits.notFoundGraceSeconds), lockedDeferMs: 60_000, overdueAfterMs: seconds(limits.overdueAfterSeconds) },
};

let passes = 0;
/** The scheduled run's wiring. `passSequence` is worker-local: it rotates which company goes first, as the stock recovery does. */
const sendDeps = createSendTaxSubmissionDeps(orders, publishTeamNoticeDue);
const runDeps: RunDueTaxSubmissionChecksDependencies | null = checkDeps && sendDeps && {
  listCompaniesWithDueChecks,
  claimNextDueTaxSubmission: (companyId, now, leaseUntil) => withTenantIsolation(companyId, () => claimNextDueTaxSubmission(companyId, now, leaseUntil)),
  checkClaimed: (companyId, submission, signal) => withTenantIsolation(companyId, () => checkTaxSubmission({ trigger: "scheduled", companyId, submission }, signal, checkDeps)),
  republishClaimed: (companyId, submission) => withTenantIsolation(companyId, async () => {
    // The due time moves on first (and the claim is released) so the handler can claim the row and the next run leaves it alone while its job runs.
    const deferred = await deferCheck(submission.saleDocumentId, nextCheckAt(submission, clock(), taxSubmissionCadence));
    if (!deferred.success) return deferred;
    const published = await applicationEventBus().publishEvent("tax_submission_queued", { companyId, saleDocumentId: submission.saleDocumentId });
    return published.success ? ok(null) : published;
  }),
  passSequence: () => passes++,
  budget: { startCutoffMs: limits.checkRunBudgetMs, hardEndMs: limits.checkRunHardEndMs, perCompanyPerRound: limits.checksPerCompanyRound },
  claimLeaseMs: seconds(limits.claimLeaseSeconds), signalAfter: (ms) => AbortSignal.timeout(ms), log, clock,
};

/** One run of the checks with the wiring above; `overrides` lets tests scale the budget. `null` when invoicing is not configured. */
export const runTaxSubmissionChecks = (signal: AbortSignal, overrides: Partial<RunDueTaxSubmissionChecksDependencies> = {}) => runDeps ? runDueTaxSubmissionChecks(signal, { ...runDeps, ...overrides }) : null;

/** Called once by the worker at startup, with the real environment and logger. */
export const warnIfTaxSubmissionChecksUnconfigured = (): boolean => invoicingEnabled && warnUnconfigured(invoicingEnv, (fields, message) => log.warn(fields, message));

/** The job `check-tax-submissions`. A deployment without the Factpro configuration has nothing to check. */
export const checkTaxSubmissionsJob: ScheduledJobHandler = async ({ signal }) => {
  const result = await runTaxSubmissionChecks(signal);
  if (!result) return ok(undefined);
  return result.success ? ok(undefined) : err({ ...result.error, retryable: false });
};

type Ready = Readonly<{ issue: IssueSaleDocumentDeps; store: StoreTaxSubmissionXmlDeps; files: TaxSubmissionProvider }>;

/** A company outside Peru is `unavailable` whatever the configuration; a misconfigured server answers 503 only to Peru. */
function ready(access: SellerAccess): Result<Ready, InvoicingUnavailable | Misconfigured> {
  if (!invoicingCountryOf(access.country)) return err(invoicingUnavailable());
  if (!invoicingEnv.tokenKey || !issueDeps || !storeXmlDeps || !provider) return misconfigured();
  return ok({ issue: issueDeps, store: storeXmlDeps, files: provider });
}

const readDeps = { countryOf: invoicingCountryOf, findOrderDocumentsCard: saleDocumentRepository.findOrderDocumentsCard, findFiscalProfile: findCompanyFiscalProfile,
  overdueAfterMs: seconds(limits.overdueAfterSeconds), clock };

const voucherDeps = { countryOf: invoicingCountryOf, findFiscalProfile: findCompanyFiscalProfile, canSubmit: (access: SellerAccess) => ready(access).success };
const printableDeps = { contentOf: printableContentOf, findOrderTaxDocumentId: saleDocumentRepository.findOrderTaxDocumentId,
  findTaxSubmission: saleDocumentRepository.findTaxSubmission, findOrderDocumentKinds: salesNoteRepository.findOrderDocumentKinds, findSalesNote: salesNoteRepository.findSalesNote };

/** The submission use cases, wired. The routes call these; they run inside the request's company context. */
export const saleDocuments = {
  /** What a sale can choose to issue, and whether that choice could be issued, before the order exists. */
  voucherOptions: (access: SellerAccess) => voucherOptions(access, voucherDeps),
  checkVoucher: (access: SellerAccess, input: Readonly<{ choice: VoucherChoice; total: Money }>) => checkVoucher(input, access, voucherDeps),
  readPrintableDocument: (access: SellerAccess, orderId: OrderId) => readPrintableDocument({ orderId }, access, printableDeps),
  previewSaleDocument: async (access: SellerAccess, input: PreviewSaleDocumentInput) => {
    const wired = ready(access);
    return wired.success ? previewSaleDocument(input, access, { countryOf: invoicingCountryOf, ...orderCapabilities, findOrderTaxDocumentId: saleDocumentRepository.findOrderTaxDocumentId, findFiscalProfile: findCompanyFiscalProfile, sha256Hex, clock }) : wired;
  },
  issueSaleDocument: async (access: SellerAccess, input: IssueSaleDocumentInput) => {
    const wired = ready(access);
    return wired.success ? issueSaleDocument(input, access, wired.data.issue) : wired;
  },
  /** A nota de venta works without the provider's configuration: only the country switch decides. */
  previewSalesNote: (access: SellerAccess, input: PreviewSalesNoteInput) => previewSalesNote(input, access, { countryOf: invoicingCountryOf, ...orderCapabilities,
    findOrderDocumentKinds: salesNoteRepository.findOrderDocumentKinds, findDocumentSeries, sha256Hex, clock }),
  issueSalesNote: (access: SellerAccess, input: IssueSalesNoteInput) => issueSalesNote(input, access, issueSalesNoteDeps),
  /** Comprobar ahora: the same check as the job, through the same claim. */
  checkTaxSubmission: async (access: SellerAccess, input: Readonly<{ orderId: OrderId; saleDocumentId: SaleDocumentId; recheckAccepted?: boolean }>, signal: AbortSignal) => {
    if (!invoicingCountryOf(access.country)) return err(invoicingUnavailable());
    if (!invoicingEnv.tokenKey || !checkDeps) return misconfigured();
    return checkTaxSubmission({ trigger: "manual", access, ...input }, signal, checkDeps);
  },
  readOrderSaleDocuments: (access: SellerAccess, order: OrderForSaleDocument) => readOrderSaleDocuments({ order }, access, readDeps),
  readSaleDocumentCard: (access: SellerAccess, orderId: OrderId) => readSaleDocumentCard({ orderId }, access, { ...readDeps, findOrderForSaleDocument: orderCapabilities.findOrderForSaleDocument }),
  downloadSaleDocumentFile: async (access: SellerAccess, input: DownloadSaleDocumentFileInput) => {
    if (!invoicingCountryOf(access.country)) return err(invoicingUnavailable());
    const drawSaleDocumentPdf = saleDocumentPdfDrawerOf(access.country);
    const drawSalesNotePdf = salesNotePdfDrawerOf(access.country);
    if (!drawSaleDocumentPdf || !drawSalesNotePdf) return err(invoicingUnavailable());
    // A nota de venta prints without the provider's configuration. A boleta or factura still needs it (its XML and provider links), as before.
    const wired = ready(access);
    if (!wired.success && input.file === "xml") return wired;
    const tax = wired.success ? wired.data : null;
    const providerUnavailable = { code: "FILE_UNAVAILABLE", message: "The invoicing provider is not configured", stage: "unreachable", providerStatusCode: null } as const;
    return downloadSaleDocumentFile(input, access, {
      countryOf: invoicingCountryOf, findTaxSubmission: saleDocumentRepository.findTaxSubmission, findTaxSubmissionXml, findSalesNote: salesNoteRepository.findSalesNote, drawSalesNotePdf,
      storeTaxSubmissionXml: async (submission, trigger, signal) => tax ? storeTaxSubmissionXml(submission, trigger, signal, tax.store) : err({ code: "PERSISTENCE_UNAVAILABLE", message: "The invoicing provider is not configured" }),
      fetchProviderFile: async (companyId, link, options) => tax ? tax.files.openFile(companyId, link, options) : err(providerUnavailable), drawSaleDocumentPdf, signalAfter: (ms) => AbortSignal.timeout(ms),
      limits: { xmlFetchTimeoutMs: limits.xmlFetchTimeoutMs, pdfFirstByteTimeoutMs: limits.pdfFirstByteTimeoutMs, pdfIdleTimeoutMs: limits.pdfIdleTimeoutMs }, log,
    });
  },
};

const readAutomaticIssueDeps = (access: SellerAccess): ReadAutomaticIssueDeps => ({
  countryOf: invoicingCountryOf, configured: ready(access).success, findFiscalProfile: findCompanyFiscalProfile, findAutomaticIssueSince: orders.automaticIssue.findSince,
});

/** The setting «issue on delivery». It runs inside the request's company context. */
export const automaticIssue = {
  read: (access: SellerAccess) => readAutomaticIssue(access, readAutomaticIssueDeps(access)),
  change: (access: SellerAccess, input: Readonly<{ on: boolean }>) => changeAutomaticIssue(input, access, { ...readAutomaticIssueDeps(access), saveAutomaticIssueSince: orders.automaticIssue.saveSince, log, clock }),
};

/** What Yoyos did by itself about an order's document, as its screens show it. Both run inside the request's company context. */
export const orderTaxDocuments = {
  read: (access: SellerAccess, orderId: OrderId, sendUrlOf: ReadOrderTaxDocumentDeps["sendUrlOf"]) => readOrderTaxDocument({ orderId }, access, {
    countryOf: invoicingCountryOf, findDocumentRecipient, findDocumentRequest: orders.documentRequests.findDocumentRequest,
    findOrderTaxDocumentId: saleDocumentRepository.findOrderTaxDocumentId, findTaxSubmission: saleDocumentRepository.findTaxSubmission, findDocumentShare, sendUrlOf,
  }),
  markHandedOver: (orderId: OrderId) => markDocumentHandedOver({ orderId }, { findDocumentRequest: orders.documentRequests.findDocumentRequest,
    findDocumentShare, markDocumentShareHandedOver, clock }),
};

/** The public link of a document: no session, the company comes from the link. */
export const sharedDocuments = {
  openingsPerMinute: invoicingEnv.limits.sharedDocumentOpeningsPerMinute,
  open: (shareId: string) => openSharedDocument({ shareId }, {
    findDocumentOfShare, withTenant: async (companyId, work) => await withTenantIsolation(companyId, work), findCompanyCountry,
    findTaxSubmission: saleDocumentRepository.findTaxSubmission, drawerOf: saleDocumentPdfDrawerOf, log, clock,
  }),
};
