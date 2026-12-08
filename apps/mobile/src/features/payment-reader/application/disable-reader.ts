import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { readPaymentMaxAgeMs } from "../domain/read-payment";
import type { NativeReader, ReaderError, ReaderStateStore } from "./ports";

type Dependencies = Readonly<{ native: Pick<NativeReader, "configure" | "clear">; store: Pick<ReaderStateStore, "clear"> }>;

/** Stops reading and drops the queue and the stored state. `ownerKey` is the owner the native side keeps: the account's own after a deliberate turn-off, none after a sign-out. */
export async function disableReader(dependencies: Dependencies, ownerKey: string, previousOwnerKey: string = ownerKey): Promise<Result<void, ReaderError>> {
  // Off first, so no capture is queued behind the clear.
  const configured = await dependencies.native.configure({ enabled: false, ownerKey, packages: [], maxAgeMs: readPaymentMaxAgeMs });
  const cleared = await dependencies.native.clear();
  await dependencies.store.clear(previousOwnerKey);
  if (!configured.success) return err(configured.error);
  return cleared.success ? ok(undefined) : err(cleared.error);
}
