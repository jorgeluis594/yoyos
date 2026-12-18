import type { ReceiptId } from "@core/src/features/invoicing/domain/receipt";

/** A document was stored `queued` and committed: the handler sends it to the provider without waiting for the next scheduled run. */
export type ElectronicReceiptCreated = Readonly<{ companyId: string; receiptId: ReceiptId }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { electronic_receipt_created: ElectronicReceiptCreated }
}

/** The retry of this handler is the scheduled check job (the row stays due), so the job runs once and expires quickly (initial values, adjustable). This module stays free of runtime imports so event-handlers can read it while loading. */
export const sendElectronicReceiptPolicy = { retries: 0, retryDelaySeconds: 0, exponentialBackoff: false, concurrency: 4, expireInSeconds: 60, deleteAfterSeconds: 7 * 24 * 3600 } as const;
export const sendElectronicReceiptQueueId = "send-electronic-receipt";
