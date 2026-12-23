import { signIn as runSignIn } from "@mobile/features/users/application/sign-in";
import { register as runRegister } from "@mobile/features/users/application/register";
import { completeCompany as runCompleteCompany } from "@mobile/features/users/application/complete-company";
import { createCompanyApi } from "@mobile/features/companies/infrastructure/company-api";
import { restoreSession as runRestoreSession } from "@mobile/features/users/application/restore-session";
import { signOut as runSignOut } from "@mobile/features/users/application/sign-out";
import type { RemoteRevocation, SignOutDependencies } from "@mobile/features/users/application/sign-out";
import type { AppError, Result } from "@shared/result";
import type { ReadyAccess, UserAccess } from "@mobile/features/users/application/user-access";
import { createAuthAdapter, type AuthClientBoundary, type SecureSessionStorage } from "@mobile/features/users/infrastructure/auth-adapter";
import { createAccessApi } from "@mobile/features/users/infrastructure/access-api";
import { createApiClient } from "@mobile/shared/infrastructure/api-client";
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
) {
  const auth = createAuthAdapter(client, storage, {
    accountVerificationUrl: `${coreUrl}/account-verified`,
    passwordResetRedirectTo: `${coreUrl}/reset-password`,
  });
  const refusalListeners = new Set<(code: AccessRefusalCode) => void>();
  const request = createApiClient(auth, fetcher, (code) => refusalListeners.forEach((listener) => listener(code)));
  const readAccess = createAccessApi(request);
  const sendCompany = createCompanyApi(request);
  let lastStatus: UserAccess["status"] | null = null;
  const notifyWhenReady = <R extends Result<UserAccess | null, AppError>>(result: R): R => {
    if (result.success) lastStatus = result.data?.status ?? null;
    if (result.success && result.data !== null && result.data.status === "ready") void onSignedIn(result.data);
    return result;
  };
  /** A later look at the access: it notifies only when it becomes ready again, as after a reactivation. */
  const refreshAccess = async () => {
    const result = await readAccess();
    if (!result.success) return result;
    if (result.data.status === "ready" && lastStatus !== "ready") return notifyWhenReady(result);
    lastStatus = result.data.status;
    return result;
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
    signIn: async (input: Parameters<typeof runSignIn>[0]) => notifyWhenReady(await runSignIn(input, { signIn: auth.signIn, readAccess })),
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
