import { createHash } from "node:crypto";
import { err, map, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { orders } from "@core/src/features/orders/composition";
import type { OrderForReceipt, ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import type { ScheduledJobHandler } from "@core/src/shared/events/application/contracts";
import type { Cadence } from "@core/src/features/invoicing/domain/receipt";
import type { ProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import { downloadReceiptFile, type DownloadReceiptFileInput } from "@core/src/features/invoicing/application/download-receipt-file";
import { issueReceipt, type IssueReceiptDeps, type IssueReceiptInput } from "@core/src/features/invoicing/application/issue-receipt";
import { runDueReceiptChecks, type RunDueReceiptChecksDependencies } from "@core/src/features/invoicing/application/run-due-receipt-checks";
import { previewReceipt, type PreviewReceiptInput } from "@core/src/features/invoicing/application/preview-receipt";
import { checkReceipt, type CheckReceiptDeps } from "@core/src/features/invoicing/application/check-receipt";
import { sendQueuedReceipt, type SendQueuedReceiptDeps } from "@core/src/features/invoicing/application/send-queued-receipt";
import { applicationEventBus } from "@core/src/composition/event-bus";
import type { EventHandler } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { readOrderReceipt, readReceiptCard } from "@core/src/features/invoicing/application/read-order-receipt";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import { storeReceiptXml, type StoreReceiptXmlDeps } from "@core/src/features/invoicing/application/store-receipt-xml";
import { findCompanyFiscalProfile, invoicingCountryOf } from "@core/src/features/invoicing/composition";
import { createFactproV3Provider } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-provider";
import { createFactproV2Provider } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-provider";
import type { ReceiptProvider } from "@core/src/features/invoicing/application/receipt-provider";
import { warnIfReceiptChecksUnconfigured as warnUnconfigured } from "@core/src/features/invoicing/infrastructure/receipt-checks-warning";
import { invoicingEnabled, invoicingEnv } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { findIssuerTaxId } from "@core/src/features/invoicing/infrastructure/fiscal-profile-repository";
import { findSealedToken } from "@core/src/features/invoicing/infrastructure/provider-token-repository";
import { claimNextDueReceipt, claimQueuedReceipt, claimReceipt, deferCheck, listCompaniesWithDueChecks, markSending, releaseClaim, saveCheckResult } from "@core/src/features/invoicing/infrastructure/receipt-checks-repository";
import { receiptRepository } from "@core/src/features/invoicing/infrastructure/receipt-repository";
import { takeNextNumber } from "@core/src/features/invoicing/infrastructure/receipt-series-repository";
import { findReceiptXml, saveReceiptXml } from "@core/src/features/invoicing/infrastructure/receipt-xml-repository";
import { readSignedXml } from "@core/src/features/invoicing/infrastructure/countries/peru/signed-xml-reader";
import { openToken } from "@core/src/shared/infrastructure/token-seal";

type Misconfigured = Readonly<{ code: "INVOICING_MISCONFIGURED"; message: string }>;
const misconfigured = (): Result<never, Misconfigured> => err({ code: "INVOICING_MISCONFIGURED", message: "Electronic invoicing is not configured" });

const { limits } = invoicingEnv;
const seconds = (value: number) => value * 1000;
/** The check schedule of section 6.2 with the environment's values. */
export const receiptCadence: Cadence = {
  deliveryFastEveryMs: seconds(limits.delivery.fastSeconds), deliveryFastForMs: seconds(limits.delivery.fastWindowSeconds), deliverySlowEveryMs: seconds(limits.delivery.slowSeconds),
  taxAuthorityFirstMs: seconds(limits.taxAuthority.firstCheckSeconds), taxAuthorityEveryMs: seconds(limits.taxAuthority.slowSeconds), taxAuthorityUntilMs: seconds(limits.taxAuthority.giveUpSeconds),
  xmlFastEveryMs: seconds(limits.xml.fastSeconds), xmlFastForMs: seconds(limits.xml.fastWindowSeconds), xmlSlowEveryMs: seconds(limits.xml.slowSeconds), xmlUntilMs: seconds(limits.xml.giveUpSeconds),
};

const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");
const clock = () => new Date();

/** Opens the company's sealed token. The clear token lives only as long as one gateway call. */
async function openCompanyToken(companyId: string): Promise<Result<ProviderToken, Readonly<{ code: string; message: string }>>> {
  if (!invoicingEnv.tokenKey) return err({ code: "TOKEN_KEY_MISSING", message: "The token key is not configured" });
  const sealed = await findSealedToken(companyId);
  if (!sealed.success) return sealed;
  if (!sealed.data) return err({ code: "TOKEN_MISSING", message: "No token is saved" });
  return map(openToken(sealed.data, invoicingEnv.tokenKey), (opened) => opened as string as ProviderToken);
}

/** The provider adapter FACTPRO_API_VERSION picks: both implement the same port, so nothing else in the wiring knows the version. */
const providerConfig = invoicingEnv.factproApiUrl
  ? { baseUrl: invoicingEnv.factproApiUrl, openToken: openCompanyToken, probeTimeoutMs: limits.probeTimeoutMs, xmlFetchTimeoutMs: limits.xmlFetchTimeoutMs, log }
  : null;
const provider: ReceiptProvider | null = providerConfig && (invoicingEnv.factproApiVersion === "v3" ? createFactproV3Provider(providerConfig) : createFactproV2Provider(providerConfig));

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

const storeXmlDeps: StoreReceiptXmlDeps | null = provider && {
  fetchXml: provider.fetchXml, readSignedXml, saveReceiptXml, sha256Hex, cadence: receiptCadence, log, clock,
  findIssuerTaxId,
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

const checkDeps: CheckReceiptDeps | null = provider && storeXmlDeps && {
  countryOf: invoicingCountryOf, transaction: checkTransaction, claimReceipt, findReceipt: receiptRepository.findReceipt,
  lockOrderReceiptLock: orders.lockOrderReceiptLock, setReceiptLock: orders.setReceiptLock,
  saveCheckResult, deferCheck, releaseClaim, lookupReceipt: provider.lookup, storeReceiptXml: (receipt, trigger, signal) => storeReceiptXml(receipt, trigger, signal, storeXmlDeps),
  signalAfter: (ms) => AbortSignal.timeout(ms), cadence: receiptCadence, log, clock,
  limits: { claimLeaseMs: seconds(limits.claimLeaseSeconds), lookupTimeoutMs: limits.lookupTimeoutMs, xmlFetchTimeoutMs: limits.xmlFetchTimeoutMs,
    notFoundGraceMs: seconds(limits.notFoundGraceSeconds), lockedDeferMs: 60_000, overdueAfterMs: seconds(limits.overdueAfterSeconds) },
};

/** The send's verdict transaction: it waits at most 1 s for the order row, because it holds a verdict the provider will not give again by a send. */
const sendTransaction: SendQueuedReceiptDeps["transaction"] = async (companyId, work) => {
  try { return await withTenantIsolation(companyId, () => withinTransaction(work, { lockTimeoutMs: 1000, statementTimeoutMs: 1000, timeout: 3000 })); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "electronic_receipt_store_failed", operation: "transaction_send", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "electronic_receipt_store_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the send's result" });
  }
};

const sendDeps: SendQueuedReceiptDeps | null = provider && storeXmlDeps && {
  findReceipt: receiptRepository.findReceipt, markSending, sendReceipt: provider.send, transaction: sendTransaction,
  lockOrderReceiptLock: async (orderId, options) => {
    // Without `skipLocked` the repository never answers "skipped": it waits for the row up to the transaction's lock timeout.
    const locked = await orders.lockOrderReceiptLock(orderId, options);
    return locked.success && locked.data === "skipped" ? ok(null) : locked as Result<ReceiptLock | null, PersistenceUnavailable | InvalidStoredData>;
  },
  setReceiptLock: orders.setReceiptLock, saveCheckResult, deferCheck, releaseClaim,
  storeReceiptXml: (receipt, trigger, signal) => storeReceiptXml(receipt, trigger, signal, storeXmlDeps),
  signalAfter: (ms) => AbortSignal.timeout(ms), cadence: receiptCadence, log, clock,
  limits: { sendTimeoutMs: limits.sendTimeoutMs, xmlFetchTimeoutMs: limits.xmlFetchTimeoutMs, lockedDeferMs: 60_000, overdueAfterMs: seconds(limits.overdueAfterSeconds) },
};

let passes = 0;
/** The scheduled run's wiring. `passSequence` is worker-local: it rotates which company goes first, as the stock recovery does. */
const runDeps: RunDueReceiptChecksDependencies | null = checkDeps && sendDeps && {
  listCompaniesWithDueChecks,
  claimNextDueReceipt: (companyId, now, leaseUntil) => withTenantIsolation(companyId, () => claimNextDueReceipt(companyId, now, leaseUntil)),
  checkClaimed: (companyId, receipt, signal) => withTenantIsolation(companyId, () => checkReceipt({ trigger: "scheduled", companyId, receipt }, signal, checkDeps)),
  sendClaimed: (companyId, receipt, signal) => withTenantIsolation(companyId, () => sendQueuedReceipt({ companyId, receipt, trigger: "scheduled" }, signal, sendDeps as SendQueuedReceiptDeps)),
  releaseClaimed: (companyId, receiptId, at) => withTenantIsolation(companyId, () => deferCheck(receiptId, at)),
  passSequence: () => passes++,
  budget: { startCutoffMs: limits.checkRunBudgetMs, hardEndMs: limits.checkRunHardEndMs, perCompanyPerRound: limits.checksPerCompanyRound, sendTimeoutMs: limits.sendTimeoutMs },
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

/** Handler of `electronic_receipt_created`: claims the row and sends it. The cron is the retrier, so a failure here only logs. */
export const sendElectronicReceiptHandler: EventHandler<AppEvents, "electronic_receipt_created"> = async (payload, _metadata, context) => {
  if (!sendDeps) return ok(undefined);
  const { companyId, receiptId } = payload;
  return withTenantIsolation(companyId, async () => {
    const now = clock();
    const claimed = await claimQueuedReceipt(receiptId, now, new Date(now.getTime() + seconds(limits.claimLeaseSeconds)));
    if (!claimed.success) {
      log.info({ event: "electronic_receipt_send_skipped", companyId, receiptId, trigger: "created", reason: "claim_failed", errorCode: claimed.error.code }, "electronic_receipt_send_skipped");
      return err({ code: claimed.error.code, message: claimed.error.message, retryable: false });
    }
    if (claimed.data === null) {
      log.info({ event: "electronic_receipt_send_skipped", companyId, receiptId, trigger: "created", reason: "not_claimable" }, "electronic_receipt_send_skipped");
      return ok(undefined);
    }
    if (claimed.data.status !== "queued") return ok(undefined);
    await sendQueuedReceipt({ companyId, receipt: claimed.data, trigger: "created" }, context.signal, sendDeps);
    return ok(undefined);
  });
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
    return downloadReceiptFile(input, access, {
      countryOf: invoicingCountryOf, findReceipt: receiptRepository.findReceipt, findReceiptXml,
      storeReceiptXml: (receipt, trigger, signal) => storeReceiptXml(receipt, trigger, signal, store),
      fetchProviderFile: (companyId, link, options) => files.openFile(companyId, link, options), signalAfter: (ms) => AbortSignal.timeout(ms),
      limits: { xmlFetchTimeoutMs: limits.xmlFetchTimeoutMs, pdfFirstByteTimeoutMs: limits.pdfFirstByteTimeoutMs, pdfIdleTimeoutMs: limits.pdfIdleTimeoutMs }, log,
    });
  },
};
