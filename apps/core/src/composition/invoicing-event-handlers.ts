import { defineEventHandler } from "@core/src/composition/define-event-handler";
import { issueDueDocumentPolicy, issueDueDocumentQueueId, sendTaxSubmissionPolicy, sendTaxSubmissionQueueId } from "@core/src/features/invoicing/application/events";
import { createSendTaxSubmissionHandler, type SendOrders } from "@core/src/features/invoicing/tax-submission-composition";
import { createIssueDueDocumentHandler, type DueDocumentOrders, type PublishInvoicingEvent } from "@core/src/features/invoicing/due-document-composition";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import { parseOrderDocumentDue } from "@core/src/features/orders/infrastructure/event-payloads";
import { parseTaxSubmissionQueued } from "@core/src/features/invoicing/infrastructure/event-payloads";
import type { AnyEventSubscription } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";

/** `orders` is injected, and read when a job runs: importing its wiring here would close a cycle through the event bus. */
export function createInvoicingEventHandlers(readOrders: () => SendOrders & DueDocumentOrders, publish: PublishInvoicingEvent) {
  // The cron (check-tax-submissions) is the retrier: the queued row stays due, so this job never retries.
  let sendTaxSubmissionHandler: ReturnType<typeof createSendTaxSubmissionHandler> | undefined;
  const sendTaxSubmission = defineEventHandler<AppEvents, "tax_submission_queued">("tax_submission_queued",
    (payload, metadata, context) => (sendTaxSubmissionHandler ??= createSendTaxSubmissionHandler(readOrders(), publish))(payload, metadata, context),
    { id: sendTaxSubmissionQueueId, parsePayload: parseTaxSubmissionQueued, policy: sendTaxSubmissionPolicy });
  let issueDueDocumentHandler: ReturnType<typeof createIssueDueDocumentHandler> | undefined;
  const issueDueDocument = defineEventHandler<AppEvents, "order_document_due">("order_document_due",
    (payload, metadata, context) => (issueDueDocumentHandler ??= createIssueDueDocumentHandler(readOrders(), { publish, recordTeamNotice }))(payload, metadata, context),
    { id: issueDueDocumentQueueId, parsePayload: parseOrderDocumentDue, policy: issueDueDocumentPolicy });
  const invoicingEventHandlers: AnyEventSubscription<AppEvents>[] = [sendTaxSubmission, issueDueDocument];
  return { sendTaxSubmission, invoicingEventHandlers };
}
