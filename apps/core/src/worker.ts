import { workerEventBus } from "@core/src/composition/event-bus";
import { warnIfCompanyDeletionAlertUnconfigured } from "@core/src/features/account-deletion/purge-composition";
import { recoverStockDeductionsJob } from "@core/src/features/orders/composition";
import { bootstrapEventHandlers, eventHandlers } from "@core/src/composition/event-handlers";
import { readMessageTraceSettings } from "@core/src/features/orders/infrastructure/message-trace-env";
import { warnIfTaxSubmissionChecksUnconfigured } from "@core/src/features/invoicing/sale-document-composition";
import { warnIfTaxSubmissionAlertsUnconfigured } from "@core/src/features/invoicing/tax-document-problems-composition";
import { invoicingEnabled } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { warnIfSenderKeyMissing } from "@core/src/features/wallet-payments/infrastructure/sender-key";
import { log } from "@core/src/shared/infrastructure/logger";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import { catalogOrderTtlDays, deleteExpiredMessageTracesJob, orderedHandlerIds, registerScheduledJobs, scheduledJobs } from "@core/src/composition/scheduled-jobs";

const retiredQueues = ["check-electronic-receipts", "send-electronic-receipt"] as const;
const ttlDays = catalogOrderTtlDays();
if (!ttlDays.success) throw new Error(ttlDays.error.message);
warnIfSenderKeyMissing();
// The reader and the tagging job read the taxonomy: a broken file stops the worker here, never a buyer's message. The web process never needs it.
loadTaxonomy();
const traceSettings = readMessageTraceSettings(process.env);
const { provider } = workerEventBus();
await provider.start();
// Names the invoicing rename removed: their schedule and pending jobs go; a queued submission stays due and `check-tax-submissions` publishes it again.
for (const queue of retiredQueues) {
  const retired = await provider.retireQueue(queue);
  if (!retired.success) log.error({ event: "event_queue_retire_failed", queue, errorCode: retired.error.code }, "event_queue_retire_failed");
  else if (retired.data) log.info({ event: "event_queue_retired", queue }, "event_queue_retired");
}
const bootstrap = bootstrapEventHandlers(provider, eventHandlers);
const registered = await bootstrap();
if (!registered.success) {
  await provider.stop();
  throw new Error(registered.error.message);
}
const scheduled = await registerScheduledJobs(provider, scheduledJobs(ttlDays.data, { reader: provider, handlerIds: orderedHandlerIds(eventHandlers) }, recoverStockDeductionsJob,
  deleteExpiredMessageTracesJob(undefined, undefined, traceSettings.deleteBatch)));
if (!scheduled.success) {
  await registered.data();
  await provider.stop();
  throw new Error(scheduled.error.message);
}
warnIfCompanyDeletionAlertUnconfigured();
if (invoicingEnabled) {
  warnIfTaxSubmissionChecksUnconfigured();
  warnIfTaxSubmissionAlertsUnconfigured();
}
else log.info({ event: "invoicing_disabled" }, "invoicing_disabled: INVOICING_ENABLED is not \"true\", so the check-tax-submissions and send-tax-submission-alerts jobs are not registered");
console.log("Event worker ready");

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, async () => {
  if (stopping) return;
  stopping = true;
  try {
    for (const result of [await scheduled.data(), await registered.data()]) {
      if (!result.success) throw new Error(result.error.message);
    }
    await provider.stop();
    process.exit(0);
  } catch (cause) {
    console.error("Event worker shutdown failed", cause);
    process.exit(1);
  }
});
