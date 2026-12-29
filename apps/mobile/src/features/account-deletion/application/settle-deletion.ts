import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DeletionMarker } from "@mobile/features/account-deletion/domain/deletion-marker";
import { clearDevice, type ClearDeviceDependencies, type DeletionOutcome } from "./clear-device";

export type MarkerError = Readonly<{ code: "SECURE_STORAGE_ERROR"; message: string }>;
export type DeletionMarkerStore = Readonly<{
  /** Fails when the marker cannot be read or is not valid. */
  read: () => Promise<Result<DeletionMarker | null, MarkerError>>;
  write: (marker: DeletionMarker) => Promise<Result<void, MarkerError>>;
  remove: () => Promise<Result<void, MarkerError>>;
}>;
export type CheckAccountExists = (userId: string) => Promise<Result<boolean, Readonly<{ code: "NO_ANSWER"; message: string }>>>;

export type SettleDeletionDependencies = ClearDeviceDependencies & Readonly<{ markers: DeletionMarkerStore; accountExists: CheckAccountExists }>;

/** Settles what a marker left pending. One queue: nothing is cleared while another of these runs. */
export function createDeletionSettlement(dependencies: SettleDeletionDependencies) {
  const { markers, accountExists } = dependencies;
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work);
    tail = next.catch(() => undefined);
    return next;
  };

  /** The account no longer exists: the phone is cleared, and the marker stays while trying again may help. */
  const clear = async (marker: DeletionMarker): Promise<DeletionOutcome> => {
    const deleted: DeletionMarker = { ...marker, state: "deleted" };
    // Saved first, so an app closed midway finishes at the next opening.
    await markers.write(deleted);
    const { outcome, repeat } = await clearDevice(deleted, dependencies);
    if (!repeat) await markers.remove();
    return outcome;
  };

  return {
    /** Before the session is restored. Null when there was nothing to clear. */
    atStart: (onClearing: () => void): Promise<DeletionOutcome | null> => exclusive(async () => {
      const stored = await markers.read();
      // Unreadable: nothing is cleared and the app starts as usual. The next sign-in removes it.
      if (!stored.success || !stored.data) return null;
      const marker = stored.data;
      if (marker.state === "sent") {
        const exists = await accountExists(marker.userId);
        if (!exists.success) return null;
        if (exists.data) { await markers.remove(); return null; }
      }
      onClearing();
      return clear(marker);
    }),
    /**
     * Before the credentials are sent: one attempt, whatever its result, and then the marker is gone, so it never
     * coexists with the session of another account. Fails only when the marker cannot be removed.
     */
    beforeSignIn: (): Promise<Result<void, MarkerError>> => exclusive(async () => {
      const stored = await markers.read();
      if (stored.success && !stored.data) return ok(undefined);
      if (stored.success && stored.data) {
        const marker = stored.data;
        const exists = marker.state === "sent" ? await accountExists(marker.userId) : ok(false);
        // Without an answer nothing is cleared: losing an active account's data would be worse than leaving old data.
        if (exists.success && !exists.data) await clear(marker);
      }
      return markers.remove();
    }),
    /** Core confirmed the deletion. */
    afterDeletion: (marker: DeletionMarker): Promise<DeletionOutcome> => exclusive(() => clear(marker)),
  };
}
export type DeletionSettlement = ReturnType<typeof createDeletionSettlement>;
