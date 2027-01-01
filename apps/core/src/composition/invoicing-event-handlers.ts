import { defineEventHandler } from "@core/src/composition/define-event-handler";
import { sendTaxSubmissionPolicy, sendTaxSubmissionQueueId } from "@core/src/features/invoicing/application/events";
import { createSendTaxSubmissionHandler, type OrderLocks } from "@core/src/features/invoicing/tax-submission-composition";
import { parseTaxSubmissionQueued } from "@core/src/features/invoicing/infrastructure/event-payloads";
import type { AnyEventSubscription } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";

/** `orders` is injected, and read when a job runs: importing its wiring here would close a cycle through the event bus. */
export function createInvoicingEventHandlers(readOrders: () => OrderLocks) {
  // The cron (check-tax-submissions) is the retrier: the queued row stays due, so this job never retries.
  let sendTaxSubmissionHandler: ReturnType<typeof createSendTaxSubmissionHandler> | undefined;
  const sendTaxSubmission = defineEventHandler<AppEvents, "tax_submission_queued">("tax_submission_queued",
    (payload, metadata, context) => (sendTaxSubmissionHandler ??= createSendTaxSubmissionHandler(readOrders()))(payload, metadata, context),
    { id: sendTaxSubmissionQueueId, parsePayload: parseTaxSubmissionQueued, policy: sendTaxSubmissionPolicy });
  const invoicingEventHandlers: AnyEventSubscription<AppEvents>[] = [sendTaxSubmission];
  return { sendTaxSubmission, invoicingEventHandlers };
}
