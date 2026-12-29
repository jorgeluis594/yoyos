import type { Result } from "@shared/result";
import { hasReaderOwner, noReaderOwner } from "../domain/reader-owner";
import { disableReader } from "./disable-reader";
import type { NativeReader, ReaderError, ReaderStateStore } from "./ports";

type Dependencies = Readonly<{
  native: Pick<NativeReader, "readConfiguration" | "configure" | "clear">;
  store: Pick<ReaderStateStore, "clear">;
  drain: () => Promise<void>;
}>;

/** A queue and a reader state belong to one account: another account discards them, the same one sends what was kept. */
export async function reconcileOnSignIn(dependencies: Dependencies, accountKey: string): Promise<void> {
  const configuration = await dependencies.native.readConfiguration();
  if (!configuration.success || !hasReaderOwner(configuration.data.ownerKey)) return;
  if (configuration.data.ownerKey === accountKey) {
    await dependencies.drain();
    return;
  }
  await disableReader(dependencies, noReaderOwner, configuration.data.ownerKey);
}

/** A deliberate sign-out turns the reader off and discards the queue. */
export async function releaseReaderOnSignOut(dependencies: Dependencies): Promise<Result<void, ReaderError>> {
  const configuration = await dependencies.native.readConfiguration();
  const previous = configuration.success && hasReaderOwner(configuration.data.ownerKey) ? configuration.data.ownerKey : noReaderOwner;
  return disableReader(dependencies, noReaderOwner, previous);
}
