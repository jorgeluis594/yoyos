import { register } from "@core/src/features/users/application/register";
import { createCompanyAdapter, createRegisterAccountAdapter } from "@core/src/features/users/infrastructure/register-adapters";
import { authClient } from "@core/src/shared/infrastructure/auth-client";
import { localizedPath } from "@core/app/locale";
import { keepingOrigin } from "@core/app/invitation-origin";

const registerAccountFrom = (search: string) => createRegisterAccountAdapter((account) => authClient.signUp.email({ ...account,
  callbackURL: `${window.location.origin}${localizedPath(window.location.pathname, keepingOrigin("/account-verified", search))}` }));
export const createCompanyForCurrentUser = createCompanyAdapter(fetch);

/** `search` is the page's query: the verification link comes back with the origin it names. */
export const registerWeb = (input: Parameters<typeof register>[0], search: string) => register(input, { registerAccount: registerAccountFrom(search) });
