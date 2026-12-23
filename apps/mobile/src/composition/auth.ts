import type { AuthClientBoundary } from "@mobile/features/users/infrastructure/auth-adapter";
import { createAuthOperations } from "./create-auth-operations";
import { authClient } from "@mobile/shared/infrastructure/auth-client";
import * as SecureStore from "expo-secure-store";
import { cleanNotices } from "./notice-cleanup";
import { readerAccountHooks } from "./reader-account-hooks";
import { forgetPaymentMethods, rememberPaymentMethodsCompany } from "./payment-methods-session";
import { coreUrl } from "@mobile/shared/infrastructure/core-url";

const authSdk: AuthClientBoundary = {
  signUp: (input) => authClient.signUp.email(input),
  signIn: (input) => authClient.signIn.email(input),
  sendVerificationEmail: (input) => authClient.sendVerificationEmail(input),
  requestPasswordReset: (input) => authClient.requestPasswordReset(input),
  getSession: () => authClient.getSession(),
  token: () => authClient.token(),
  signOut: (signal) => authClient.signOut({ fetchOptions: { signal } }),
};

const operations = createAuthOperations(
  authSdk,
  SecureStore,
  fetch,
  coreUrl,
  async (revocation) => { await Promise.allSettled([cleanNotices(revocation), forgetPaymentMethods(), Promise.resolve().then(() => readerAccountHooks.onSignedOut())]); },
  (access) => { rememberPaymentMethodsCompany(access.user.companyId); return readerAccountHooks.onSignedIn(access); },
);
export const { register, completeCompany, signIn, restoreSession, signOut, request, sessionGeneration, requestVerification, requestPasswordReset, refreshAccess, subscribeAccessRefused } = operations;
/** Awaited before the deactivated screen is shown. Nothing to do yet: the unsent sales are held here. */
export const onDeactivated = async (companyId: string): Promise<void> => { void companyId; };
