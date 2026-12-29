import { attemptAfter, attemptAfterCheck, type ConfirmAnswer, type DeletionAttempt } from "@mobile/features/account-deletion/domain/deletion-attempt";
import type { DeletionMarker, DeletionScope } from "@mobile/features/account-deletion/domain/deletion-marker";
import type { CheckAccountExists, DeletionMarkerStore } from "./settle-deletion";

export type DeleteAccountDependencies = Readonly<{
  isOnline: () => Promise<boolean>;
  markers: DeletionMarkerStore;
  confirm: (input: Readonly<{ password: string; scope: DeletionScope }>) => Promise<ConfirmAnswer>;
  accountExists: CheckAccountExists;
}>;

/** What the person saw and confirmed: the scope, and the name of the business when there is one. */
export type DeleteAccountRequest = Readonly<{
  password: string; scope: DeletionScope; companyName: string | null; userId: string; companyId: string | null;
}>;

/**
 * The marker is written before the request, so an app closed midway can finish: without it nothing is sent. A definite
 * refusal removes it; a lost answer leaves it, and the request is never repeated.
 */
export async function deleteAccount({ password, scope, companyName, userId, companyId }: DeleteAccountRequest, dependencies: DeleteAccountDependencies): Promise<DeletionAttempt> {
  if (!await dependencies.isOnline()) return { status: "refused", reason: "offline" };
  const marker: DeletionMarker = { userId, companyId, scope, companyName, state: "sent" };
  const written = await dependencies.markers.write(marker);
  if (!written.success) return { status: "refused", reason: "other" };
  const attempt = attemptAfter(await dependencies.confirm({ password, scope }), marker);
  if (attempt.status === "refused") await dependencies.markers.remove();
  return attempt;
}

/** **Comprobar**: asks whether the account still exists. It never deletes. */
export async function checkDeletion(marker: DeletionMarker, dependencies: Pick<DeleteAccountDependencies, "accountExists" | "markers">): Promise<DeletionAttempt> {
  const exists = await dependencies.accountExists(marker.userId);
  const attempt = attemptAfterCheck(exists.success ? exists.data : null, marker);
  if (attempt.status === "idle") await dependencies.markers.remove();
  return attempt;
}

/** The deletion of this account that was sent and whose answer is still unknown. */
export async function pendingDeletion(userId: string, markers: DeletionMarkerStore): Promise<DeletionMarker | null> {
  const stored = await markers.read();
  return stored.success && stored.data?.userId === userId && stored.data.state === "sent" ? stored.data : null;
}

/** Knows the deletion this app is still sending: its marker is not asked about until it has an answer. */
export function createDeletionRequests(dependencies: DeleteAccountDependencies) {
  let running: Promise<unknown> = Promise.resolve();
  return {
    send: (input: DeleteAccountRequest): Promise<DeletionAttempt> => {
      const next = deleteAccount(input, dependencies);
      running = next.catch(() => undefined);
      return next;
    },
    pending: async (userId: string): Promise<DeletionMarker | null> => {
      await running;
      return pendingDeletion(userId, dependencies.markers);
    },
  };
}
