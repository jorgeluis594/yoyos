import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";

/** A document was stored `queued` and committed: the handler sends it to the provider without waiting for the next scheduled run. */
export type TaxSubmissionQueued = Readonly<{ companyId: string; saleDocumentId: SaleDocumentId }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { tax_submission_queued: TaxSubmissionQueued }
}

/** A send that certainly did not reach the provider fails the attempt and pg-boss retries it, at most 3 times (initial values, adjustable); after the last one Yoyos stops sending. This module stays free of runtime imports so event-handlers can read it while loading. */
export const sendTaxSubmissionPolicy = { retries: 3, retryDelaySeconds: 5, exponentialBackoff: true, concurrency: 4, expireInSeconds: 60, deleteAfterSeconds: 7 * 24 * 3600 } as const;
export const sendTaxSubmissionQueueId = "send-tax-submission";

/** One due request at a time per job; the request and the minute job are the retry, never pg-boss. */
export const issueDueDocumentPolicy = { retries: 0, concurrency: 4, expireInSeconds: 30, deleteAfterSeconds: 7 * 24 * 3600 } as const;
export const issueDueDocumentQueueId = "issue-due-document";
