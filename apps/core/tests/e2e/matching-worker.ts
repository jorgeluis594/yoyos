import { createEventBusRuntime } from "@core/src/composition/event-bus";
import { bootstrapEventHandlers, matchReceivedWalletPayment, matchReportedPayment, sendElectronicReceipt } from "@core/src/composition/event-handlers";

// The E2E journeys that confirm payments by themselves need the two matching consumers, and the ones that issue a receipt need the consumer that sends it to the provider, and nothing else: no scheduled job and no other
// handler runs, so the other journeys keep their behavior without a worker. `server-setup.ts` starts and stops this process next to the server.
const { provider } = createEventBusRuntime(true);
await provider.start();
const registered = await bootstrapEventHandlers(provider, [matchReportedPayment, matchReceivedWalletPayment, sendElectronicReceipt])();
if (!registered.success) {
  await provider.stop();
  throw new Error(registered.error.message);
}
console.log("Matching worker ready");

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, async () => {
  if (stopping) return;
  stopping = true;
  try {
    const stopped = await registered.data();
    if (!stopped.success) throw new Error(stopped.error.message);
    await provider.stop();
    process.exit(0);
  } catch (cause) {
    console.error("Matching worker shutdown failed", cause);
    process.exit(1);
  }
});
