import { createHash } from "node:crypto";
import { err, map, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { Cadence } from "@core/src/features/invoicing/domain/receipt";
import type { ProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { EventHandler } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { sendQueuedReceipt, type SendQueuedReceiptDeps } from "@core/src/features/invoicing/application/send-queued-receipt";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { storeReceiptXml, type StoreReceiptXmlDeps } from "@core/src/features/invoicing/application/store-receipt-xml";
import { createFactproV3Provider } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-provider";
import { createFactproV2Provider } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-provider";
import type { ReceiptProvider } from "@core/src/features/invoicing/application/receipt-provider";
import { invoicingEnv } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { findIssuerTaxId } from "@core/src/features/invoicing/infrastructure/fiscal-profile-repository";
import { findSealedToken } from "@core/src/features/invoicing/infrastructure/provider-token-repository";
import { sendElectronicReceiptPolicy } from "@core/src/features/invoicing/application/events";
import { decideAfterSend } from "@core/src/features/invoicing/application/send-outcome-to-handler-result";
import { claimQueuedReceipt, deferCheck, markSending, releaseClaim, saveCheckResult } from "@core/src/features/invoicing/infrastructure/receipt-checks-repository";
import { receiptRepository } from "@core/src/features/invoicing/infrastructure/receipt-repository";
import { saveReceiptXml } from "@core/src/features/invoicing/infrastructure/receipt-xml-repository";
import { readSignedXml } from "@core/src/features/invoicing/infrastructure/countries/peru/signed-xml-reader";
import { openToken } from "@core/src/shared/infrastructure/token-seal";

// The worker side of the delivery to the provider. It imports neither the event bus nor the orders wiring (the caller injects the order locks), so the event handlers
// can register the send without a dependency cycle; `receipt-composition.ts` reuses the provider, the cadence and the XML wiring from here.

export const { limits } = invoicingEnv;
export const seconds = (value: number) => value * 1000;
/** The check schedule of section 6.2 with the environment's values. */
export const receiptCadence: Cadence = {
  deliveryFastEveryMs: seconds(limits.delivery.fastSeconds), deliveryFastForMs: seconds(limits.delivery.fastWindowSeconds), deliverySlowEveryMs: seconds(limits.delivery.slowSeconds),
  taxAuthorityFirstMs: seconds(limits.taxAuthority.firstCheckSeconds), taxAuthorityEveryMs: seconds(limits.taxAuthority.slowSeconds), taxAuthorityUntilMs: seconds(limits.taxAuthority.giveUpSeconds),
  xmlFastEveryMs: seconds(limits.xml.fastSeconds), xmlFastForMs: seconds(limits.xml.fastWindowSeconds), xmlSlowEveryMs: seconds(limits.xml.slowSeconds), xmlUntilMs: seconds(limits.xml.giveUpSeconds),
};

export const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");
export const clock = () => new Date();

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
export const provider: ReceiptProvider | null = providerConfig && (invoicingEnv.factproApiVersion === "v3" ? createFactproV3Provider(providerConfig) : createFactproV2Provider(providerConfig));

export const storeXmlDeps: StoreReceiptXmlDeps | null = provider && {
  fetchXml: provider.fetchXml, readSignedXml, saveReceiptXml, sha256Hex, cadence: receiptCadence, log, clock,
  findIssuerTaxId,
};


/** What the send needs from the orders: the order row lock and the order's receipt lock. The orders wiring supplies them. */
export type OrderLocks = Readonly<{
  lockOrderReceiptLock: (orderId: OrderId, options: Readonly<{ skipLocked: boolean }>) => Promise<Result<ReceiptLock | null | "skipped", PersistenceUnavailable | InvalidStoredData>>;
  setReceiptLock: (orderId: OrderId, lock: ReceiptLock | null) => Promise<Result<null, PersistenceUnavailable>>;
}>;

/** The send's verdict transaction: it waits at most 1 s for the order row, because it holds a verdict the provider will not give again by a send. */
const sendTransaction: SendQueuedReceiptDeps["transaction"] = async (companyId, work) => {
  try { return await withTenantIsolation(companyId, () => withinTransaction(work, { lockTimeoutMs: 1000, statementTimeoutMs: 1000, timeout: 3000 })); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "electronic_receipt_store_failed", operation: "transaction_send", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "electronic_receipt_store_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the send's result" });
  }
};

export const createSendQueuedReceiptDeps = (orders: OrderLocks): SendQueuedReceiptDeps | null => provider && storeXmlDeps && {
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


/** The attempts of one job: the first plus the pg-boss retries. */
const maxSendAttempts = sendElectronicReceiptPolicy.retries + 1;

/** The send's last attempt that did not reach the provider: Yoyos stops sending. `nextCheckAt = null` on the queued row is the marker; nothing claims or sends it again and the card warns at once. */
async function giveUp(companyId: string, receiptId: string): Promise<void> {
  await deferCheck(receiptId as never, null);
  log.error({ event: "electronic_receipt_send_given_up", companyId, receiptId, attempts: maxSendAttempts }, "electronic_receipt_send_given_up");
}

/**
 * Handler of `electronic_receipt_created`: claims the row and sends it. A send that certainly did not reach the provider fails the attempt (`retryable`) and pg-boss retries it
 * up to `retries` times; after the last one it gives up. Any other outcome completes the job: the lookups of the check job own it from there.
 */
export const createSendElectronicReceiptHandler = (orders: OrderLocks): EventHandler<AppEvents, "electronic_receipt_created"> => {
  const sendDeps = createSendQueuedReceiptDeps(orders);
  return async (payload, _metadata, context) => {
    if (!sendDeps) return ok(undefined);
    const { companyId, receiptId } = payload;
    return withTenantIsolation(companyId, async () => {
      const now = clock();
      const claimed = await claimQueuedReceipt(receiptId, now, new Date(now.getTime() + seconds(limits.claimLeaseSeconds)));
      if (!claimed.success) {
        log.info({ event: "electronic_receipt_send_skipped", companyId, receiptId, trigger: "created", reason: "claim_failed", errorCode: claimed.error.code }, "electronic_receipt_send_skipped");
        // Nothing was sent. The last attempt leaves the row due, so the check job publishes the event again.
        return err({ code: claimed.error.code, message: claimed.error.message, retryable: context.attempt < maxSendAttempts });
      }
      if (claimed.data === null) {
        log.info({ event: "electronic_receipt_send_skipped", companyId, receiptId, trigger: "created", reason: "not_claimable" }, "electronic_receipt_send_skipped");
        return ok(undefined);
      }
      if (claimed.data.status !== "queued") return ok(undefined);
      const sent = await sendQueuedReceipt({ companyId, receipt: claimed.data, trigger: "created" }, context.signal, sendDeps);
      const decision = decideAfterSend(sent, context.attempt, maxSendAttempts);
      if (decision === "done") return ok(undefined);
      if (decision === "give_up") {
        await giveUp(companyId, receiptId);
        return err({ code: "SEND_GIVEN_UP", message: "The provider was not reached in any attempt", retryable: false });
      }
      // A send that could not start still holds the claim: release it so the retry can claim the row.
      if (!sent.success) await releaseClaim(claimed.data.id);
      return err({ code: sent.success ? "NOT_REACHED" : sent.error.code, message: "The provider was not reached", retryable: true });
    });
  };
};
