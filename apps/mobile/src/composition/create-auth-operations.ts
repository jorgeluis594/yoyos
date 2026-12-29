import { signIn as runSignIn } from "@mobile/features/users/application/sign-in";
import { register as runRegister } from "@mobile/features/users/application/register";
import { completeCompany as runCompleteCompany } from "@mobile/features/users/application/complete-company";
import { createCompanyApi } from "@mobile/features/companies/infrastructure/company-api";
import { restoreSession as runRestoreSession } from "@mobile/features/users/application/restore-session";
import { signOut as runSignOut } from "@mobile/features/users/application/sign-out";
import type { RemoteRevocation, SignOutDependencies } from "@mobile/features/users/application/sign-out";
import type { AppError, Result } from "@shared/result";
import { can, type ReadyAccess, type UserAccess } from "@mobile/features/users/application/user-access";
import { readerAccountHooks } from "./reader-account-hooks";
import { createAuthAdapter, type AuthClientBoundary, type SecureSessionStorage } from "@mobile/features/users/infrastructure/auth-adapter";
import { createAccessApi } from "@mobile/features/users/infrastructure/access-api";
import { createApiClient } from "@mobile/shared/infrastructure/api-client";
import { createDeletionSettlement, type SettleDeletionDependencies } from "@mobile/features/account-deletion/application/settle-deletion";
import type { DeletionMarker } from "@mobile/features/account-deletion/domain/deletion-marker";
import type { AccessRefusalCode } from "@/shared/application/transport-error";

export function createAuthOperations(
  client: AuthClientBoundary,
  storage: SecureSessionStorage,
  fetcher: typeof fetch = fetch,
  coreUrl = "http://localhost:3000",
  /** Runs after the remote revocation is known, e.g. to dismiss notices and queue a pending unregister. */
  onSignedOut: (revocation: RemoteRevocation) => void | Promise<void> = () => {},
  /** Runs whenever access becomes ready (sign-in, restored session, company completed), e.g. to reconcile the payment reader's queue with the account. */
  onSignedIn: (access: ReadyAccess) => void | Promise<void> = () => {},
  /** Runs when the person's access is found switched off. */
  onDeactivated: () => void | Promise<void> = readerAccountHooks.onAccessLost,
  /** How a deletion asked from this phone is finished; without it the app has none to settle. */
  deletion?: Omit<SettleDeletionDependencies, "clearSession">,
) {
  const auth = createAuthAdapter(client, storage, {
    accountVerificationUrl: `${coreUrl}/account-verified`,
    passwordResetRedirectTo: `${coreUrl}/reset-password`,
  });
  const refusalListeners = new Set<(code: AccessRefusalCode) => void>();
  const request = createApiClient(auth, fetcher, (code) => refusalListeners.forEach((listener) => listener(code)));
  const readAccess = createAccessApi(request);
  const sendCompany = createCompanyApi(request);
  const settlement = deletion && createDeletionSettlement({
    ...deletion,
    clearSession: async () => {
      auth.invalidate();
      return (await auth.clearLocalSession()).success ? "done" : "failed";
    },
  });
  let lastStatus: UserAccess["status"] | null = null;
  let lastReaderAllowed = false;
  const notifyWhenReady = <R extends Result<UserAccess | null, AppError>>(result: R): R => {
    if (!result.success) return result;
    const access = result.data;
    lastStatus = access?.status ?? null;
    lastReaderAllowed = access?.status === "ready" && can(access, "payment_reader.use");
    if (access?.status === "ready") void onSignedIn(access);
    if (access?.status === "deactivated") void onDeactivated();
    return result;
  };
  /** A later look at the access: it notifies when the status changes, or when the payment reader is given or taken away. */
  const refreshAccess = async () => {
    const result = await readAccess();
    if (!result.success) return result;
    const next = result.data;
    const readerChanged = next.status === "ready" && can(next, "payment_reader.use") !== lastReaderAllowed;
    return next.status !== lastStatus || readerChanged ? notifyWhenReady(result) : result;
  };
  const completeCompany = async (input: Parameters<typeof runCompleteCompany>[0]) =>
    notifyWhenReady(await runCompleteCompany(input, { createCompany: sendCompany, readAccess }));
  return {
    request,
    refreshAccess,
    subscribeAccessRefused: (listener: (code: AccessRefusalCode) => void) => {
      refusalListeners.add(listener);
      return () => { refusalListeners.delete(listener); };
    },
    sessionGeneration: auth.generation,
    register: (input: Parameters<typeof runRegister>[0]) => runRegister(input, { registerAccount: auth.registerAccount }),
    requestVerification: (email: string) => auth.requestVerification({ email }),
    requestPasswordReset: (email: string) => auth.requestPasswordReset({ email }),
    completeCompany,
    /** A deletion left pending is settled first: the credentials are sent only once its marker is gone. */
    signIn: async (input: Parameters<typeof runSignIn>[0]) => notifyWhenReady(await runSignIn(input, {
      signIn: (credentials) => {
        const send = () => auth.signIn(credentials);
        return settlement ? settlement.signIn(send) : send();
      },
      readAccess,
    })),
    settleDeletionAtStart: async (onClearing: () => void) => (await settlement?.atStart(onClearing)) ?? null,
    clearDeletedAccount: async (marker: DeletionMarker, onClearing: () => Promise<void>) => (await settlement?.afterDeletion(marker, onClearing)) ?? null,
    restoreSession: async () => notifyWhenReady(await runRestoreSession({ restoreSession: auth.restoreSession, readAccess })),
    signOut: (clearPrivateState: () => void = () => {}) => {
      const dependencies: SignOutDependencies = {
        invalidatePendingOperations: auth.invalidate,
        revokeSession: auth.revokeSession,
        clearLocalSession: auth.clearLocalSession,
        clearPrivateState: (revocation) => { clearPrivateState(); void onSignedOut(revocation); },
      };
      return runSignOut(dependencies);
    },
  };
}
