import { defineEventHandler } from "@core/src/composition/define-event-handler";
import { orders } from "@core/src/features/orders/composition";
import { sendTaxSubmissionPolicy, sendTaxSubmissionQueueId } from "@core/src/features/invoicing/application/events";
import { createSendTaxSubmissionHandler } from "@core/src/features/invoicing/tax-submission-composition";
import { parseTaxSubmissionQueued } from "@core/src/features/invoicing/infrastructure/event-payloads";
import type { AnyEventSubscription } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";

// The cron (check-tax-submissions) is the retrier: the queued row stays due, so this job never retries.
let sendTaxSubmissionHandler: ReturnType<typeof createSendTaxSubmissionHandler> | undefined;
export const sendTaxSubmission = defineEventHandler<AppEvents, "tax_submission_queued">("tax_submission_queued",
  (payload, metadata, context) => (sendTaxSubmissionHandler ??= createSendTaxSubmissionHandler(orders))(payload, metadata, context),
  { id: sendTaxSubmissionQueueId, parsePayload: parseTaxSubmissionQueued, policy: sendTaxSubmissionPolicy });

export const invoicingEventHandlers: AnyEventSubscription<AppEvents>[] = [sendTaxSubmission];
