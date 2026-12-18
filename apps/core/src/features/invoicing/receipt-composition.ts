import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { orders } from "@core/src/features/orders/composition";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { nextCheckAt, type ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import type { ScheduledJobHandler } from "@core/src/shared/events/application/contracts";
import { downloadReceiptFile, type DownloadReceiptFileInput } from "@core/src/features/invoicing/application/download-receipt-file";
import { issueReceipt, type IssueReceiptDeps, type IssueReceiptInput } from "@core/src/features/invoicing/application/issue-receipt";
import { runDueReceiptChecks, type RunDueReceiptChecksDependencies } from "@core/src/features/invoicing/application/run-due-receipt-checks";
import { previewReceipt, type PreviewReceiptInput } from "@core/src/features/invoicing/application/preview-receipt";
import { checkReceipt, type CheckReceiptDeps } from "@core/src/features/invoicing/application/check-receipt";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { readOrderReceipt, readReceiptCard } from "@core/src/features/invoicing/application/read-order-receipt";
import { invoicingUnavailable, type InvoicingUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import { storeReceiptXml, type StoreReceiptXmlDeps } from "@core/src/features/invoicing/application/store-receipt-xml";
import { findCompanyFiscalProfile, invoicingCountryOf, receiptPdfDrawerOf } from "@core/src/features/invoicing/composition";
import type { ReceiptProvider } from "@core/src/features/invoicing/application/receipt-provider";
import { warnIfReceiptChecksUnconfigured as warnUnconfigured } from "@core/src/features/invoicing/infrastructure/receipt-checks-warning";
import { invoicingEnabled, invoicingEnv } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { clock, createSendQueuedReceiptDeps, limits, provider, receiptCadence, seconds, sha256Hex, storeXmlDeps } from "@core/src/features/invoicing/receipt-delivery-composition";
import { claimNextDueReceipt, claimReceipt, deferCheck, listCompaniesWithDueChecks, releaseClaim, saveCheckResult } from "@core/src/features/invoicing/infrastructure/receipt-checks-repository";
import { receiptRepository } from "@core/src/features/invoicing/infrastructure/receipt-repository";
import { takeNextNumber } from "@core/src/features/invoicing/infrastructure/receipt-series-repository";
import { findReceiptXml } from "@core/src/features/invoicing/infrastructure/receipt-xml-repository";

type Misconfigured = Readonly<{ code: "INVOICING_MISCONFIGURED"; message: string }>;
const misconfigured = (): Result<never, Misconfigured> => err({ code: "INVOICING_MISCONFIGURED", message: "Electronic invoicing is not configured" });

/** The issue transaction: lock 2000 ms, statement 3000 ms. */
const issueTransaction: IssueReceiptDeps["transaction"] = async (companyId, work) => {
  try {
    return await withTenantIsolation(companyId, () => withinTransaction(work, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 }));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "electronic_receipt_store_failed", operation: "transaction_issue", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "electronic_receipt_store_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to issue the receipt" });
  }
};

const orderCapabilities = {
  findOrderForReceipt: (orderId: OrderId) => orders.findOrderForReceipt(orderId),
  setReceiptLock: orders.setReceiptLock,
};

const issueDeps: IssueReceiptDeps | null = provider && {
  countryOf: invoicingCountryOf, transaction: issueTransaction, ...orderCapabilities, findFiscalProfile: findCompanyFiscalProfile,
  findReceipt: receiptRepository.findReceipt, findOrderReceiptId: receiptRepository.findOrderReceiptId, takeNextNumber, insertQueuedReceipt: receiptRepository.insertQueuedReceipt,
  publishReceiptCreated: (payload) => applicationEventBus().publishEvent("electronic_receipt_created", payload),
  sha256Hex, log, clock,
};

/** The check's write transaction: a scheduled check waits at most 1 s on a lock, a manual one (Comprobar ahora) as long as an issue's Tx2. */
const checkTransaction: CheckReceiptDeps["transaction"] = async (companyId, trigger, work) => {
  const timeouts = trigger === "scheduled" ? { lockTimeoutMs: 1000, statementTimeoutMs: 1000, timeout: 3000 } : { lockTimeoutMs: 2000, statementTimeoutMs: 3000, timeout: 4000 };
  try { return await withTenantIsolation(companyId, () => withinTransaction(work, timeouts)); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "electronic_receipt_store_failed", operation: `transaction_check_${trigger}`, companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "electronic_receipt_store_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to check the receipt" });
  }
};

// Local aliases: TypeScript narrows a local constant inside the closures below, not an imported binding.
const xmlDeps: StoreReceiptXmlDeps | null = storeXmlDeps;
const checkDeps: CheckReceiptDeps | null = provider && xmlDeps && {
  countryOf: invoicingCountryOf, transaction: checkTransaction, claimReceipt, findReceipt: receiptRepository.findReceipt,
  lockOrderReceiptLock: orders.lockOrderReceiptLock, setReceiptLock: orders.setReceiptLock,
  saveCheckResult, deferCheck, releaseClaim, lookupReceipt: provider.lookup, storeReceiptXml: (receipt, trigger, signal) => storeReceiptXml(receipt, trigger, signal, xmlDeps),
  signalAfter: (ms) => AbortSignal.timeout(ms), cadence: receiptCadence, log, clock,
  limits: { claimLeaseMs: seconds(limits.claimLeaseSeconds), lookupTimeoutMs: limits.lookupTimeoutMs, xmlFetchTimeoutMs: limits.xmlFetchTimeoutMs,
    notFoundGraceMs: seconds(limits.notFoundGraceSeconds), lockedDeferMs: 60_000, overdueAfterMs: seconds(limits.overdueAfterSeconds) },
};

let passes = 0;
/** The scheduled run's wiring. `passSequence` is worker-local: it rotates which company goes first, as the stock recovery does. */
const sendDeps = createSendQueuedReceiptDeps(orders);
const runDeps: RunDueReceiptChecksDependencies | null = checkDeps && sendDeps && {
  listCompaniesWithDueChecks,
  claimNextDueReceipt: (companyId, now, leaseUntil) => withTenantIsolation(companyId, () => claimNextDueReceipt(companyId, now, leaseUntil)),
  checkClaimed: (companyId, receipt, signal) => withTenantIsolation(companyId, () => checkReceipt({ trigger: "scheduled", companyId, receipt }, signal, checkDeps)),
  republishClaimed: (companyId, receipt) => withTenantIsolation(companyId, async () => {
    // The due time moves on first (and the claim is released) so the handler can claim the row and the next run leaves it alone while its job runs.
    const deferred = await deferCheck(receipt.id, nextCheckAt(receipt, clock(), receiptCadence));
    if (!deferred.success) return deferred;
    const published = await applicationEventBus().publishEvent("electronic_receipt_created", { companyId, receiptId: receipt.id });
    return published.success ? ok(null) : published;
  }),
  passSequence: () => passes++,
  budget: { startCutoffMs: limits.checkRunBudgetMs, hardEndMs: limits.checkRunHardEndMs, perCompanyPerRound: limits.checksPerCompanyRound },
  claimLeaseMs: seconds(limits.claimLeaseSeconds), signalAfter: (ms) => AbortSignal.timeout(ms), log, clock,
};

/** One run of the checks with the wiring above; `overrides` lets tests scale the budget. `null` when invoicing is not configured. */
export const runReceiptChecks = (signal: AbortSignal, overrides: Partial<RunDueReceiptChecksDependencies> = {}) => runDeps ? runDueReceiptChecks(signal, { ...runDeps, ...overrides }) : null;

/** Called once by the worker at startup, with the real environment and logger. */
export const warnIfReceiptChecksUnconfigured = (): boolean => invoicingEnabled && warnUnconfigured(invoicingEnv, (fields, message) => log.warn(fields, message));

/** The job `check-electronic-receipts`. A deployment without the Factpro configuration has nothing to check. */
export const checkElectronicReceiptsJob: ScheduledJobHandler = async ({ signal }) => {
  const result = await runReceiptChecks(signal);
  if (!result) return ok(undefined);
  return result.success ? ok(undefined) : err({ ...result.error, retryable: false });
};

type Ready = Readonly<{ issue: IssueReceiptDeps; store: StoreReceiptXmlDeps; files: ReceiptProvider }>;

/** A company outside Peru is `unavailable` whatever the configuration; a misconfigured server answers 503 only to Peru. */
function ready(access: SellerAccess): Result<Ready, InvoicingUnavailable | Misconfigured> {
  if (!invoicingCountryOf(access.country)) return err(invoicingUnavailable());
  if (!invoicingEnv.tokenKey || !issueDeps || !storeXmlDeps || !provider) return misconfigured();
  return ok({ issue: issueDeps, store: storeXmlDeps, files: provider });
}

const readDeps = { countryOf: invoicingCountryOf, findLatestReceiptCard: receiptRepository.findLatestReceiptCard, findFiscalProfile: findCompanyFiscalProfile,
  overdueAfterMs: seconds(limits.overdueAfterSeconds), clock };

/** The receipt use cases, wired. The routes call these; they run inside the request's company context. */
export const receipts = {
  previewReceipt: async (access: SellerAccess, input: PreviewReceiptInput) => {
    const wired = ready(access);
    return wired.success ? previewReceipt(input, access, { countryOf: invoicingCountryOf, ...orderCapabilities, findOrderReceiptId: receiptRepository.findOrderReceiptId, findFiscalProfile: findCompanyFiscalProfile, sha256Hex, clock }) : wired;
  },
  issueReceipt: async (access: SellerAccess, input: IssueReceiptInput) => {
    const wired = ready(access);
    return wired.success ? issueReceipt(input, access, wired.data.issue) : wired;
  },
  /** Comprobar ahora: the same check as the job, through the same claim. */
  checkReceipt: async (access: SellerAccess, input: Readonly<{ orderId: OrderId; receiptId: ReceiptId }>, signal: AbortSignal) => {
    if (!invoicingCountryOf(access.country)) return err(invoicingUnavailable());
    if (!invoicingEnv.tokenKey || !checkDeps) return misconfigured();
    return checkReceipt({ trigger: "manual", access, ...input }, signal, checkDeps);
  },
  readOrderReceipt: (access: SellerAccess, order: OrderForReceipt) => readOrderReceipt({ order }, access, readDeps),
  readReceiptCard: (access: SellerAccess, orderId: OrderId) => readReceiptCard({ orderId }, access, { ...readDeps, findOrderForReceipt: orderCapabilities.findOrderForReceipt }),
  downloadReceiptFile: async (access: SellerAccess, input: DownloadReceiptFileInput) => {
    const wired = ready(access);
    if (!wired.success) return wired;
    const { store, files } = wired.data;
    const drawReceiptPdf = receiptPdfDrawerOf(access.country);
    if (!drawReceiptPdf) return err(invoicingUnavailable());
    return downloadReceiptFile(input, access, {
      countryOf: invoicingCountryOf, findReceipt: receiptRepository.findReceipt, findReceiptXml,
      storeReceiptXml: (receipt, trigger, signal) => storeReceiptXml(receipt, trigger, signal, store),
      fetchProviderFile: (companyId, link, options) => files.openFile(companyId, link, options), drawReceiptPdf, signalAfter: (ms) => AbortSignal.timeout(ms),
      limits: { xmlFetchTimeoutMs: limits.xmlFetchTimeoutMs, pdfFirstByteTimeoutMs: limits.pdfFirstByteTimeoutMs, pdfIdleTimeoutMs: limits.pdfIdleTimeoutMs }, log,
    });
  },
};
