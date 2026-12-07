import type { DeliveryRunner } from "../application/deliver-read-payments";

/**
 * Body of the Headless JS task the native listener starts on every capture. It is the only path a capture takes
 * to core, whether the app is closed or in the foreground (then the task runs in the live JS context).
 */
export function createReaderTask(runner: Pick<DeliveryRunner, "requestDrain">): () => Promise<void> {
  return () => runner.requestDrain();
}
