import type { ReceiptId } from "@core/src/features/invoicing/domain/receipt";

/** A document was stored `queued` and committed: the handler sends it to the provider without waiting for the next scheduled run. */
export type ElectronicReceiptCreated = Readonly<{ companyId: string; receiptId: ReceiptId }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { electronic_receipt_created: ElectronicReceiptCreated }
}

/** A send that certainly did not reach the provider fails the attempt and pg-boss retries it, at most 3 times (initial values, adjustable); after the last one Yoyos stops sending. This module stays free of runtime imports so event-handlers can read it while loading. */
export const sendElectronicReceiptPolicy = { retries: 3, retryDelaySeconds: 5, exponentialBackoff: true, concurrency: 4, expireInSeconds: 60, deleteAfterSeconds: 7 * 24 * 3600 } as const;
export const sendElectronicReceiptQueueId = "send-electronic-receipt";
