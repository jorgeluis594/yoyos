import type { IncomingHttpHeaders } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import { err, ok } from "@shared/functional";
import type { Country } from "@shared/country";
import { country } from "@shared/countries/index";
import type { UserId } from "@shared/identity";
import { salesCalendarDay } from "@shared/orders-date";
import { auth } from "@core/src/shared/infrastructure/auth";
import { log } from "@core/src/shared/infrastructure/logger";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { sendEmail } from "@core/src/shared/emails/composition";
import { registerCompany } from "@core/src/features/companies/registration-composition";
import { accountInvitations } from "@core/src/features/team/composition";
import { activateAccount, type ActivateAccountInput } from "@core/src/features/users/application/activate-account";
import { checkActivationLink } from "@core/src/features/users/application/check-activation-link";
import { signUpAccount, type SignUpAccountInput } from "@core/src/features/users/application/sign-up-account";
import { accountSignupConfig } from "@core/src/features/users/infrastructure/account-signup-config";
import { findActivation, takeDailySlot, withLockedActivation, withSignupAccount } from "@core/src/features/users/infrastructure/account-signup-repository";
import { createSecret, hashNewPassword, hashSecret } from "@core/src/features/users/infrastructure/activation-secret";
import { createSendActivationLink } from "@core/src/features/users/infrastructure/emails/activation-email";
import { accountActivationRoutes } from "@core/src/features/users/presentation/account-activation-routes";
import { accountSignupRoutes } from "@core/src/features/users/presentation/account-signup-routes";

export type AccountSignupOptions = Readonly<{
  key: string;
  dailyLimit: number;
  activationDays: number;
  sendEmail: SendEmail;
  emailTimeoutMs?: number;
  clock?: () => Date;
}>;

const defaults: AccountSignupOptions = { ...accountSignupConfig, sendEmail };

/** The signup route of the sales agent; the options let each caller choose its key, limit, transport and day. */
export function createAccountSignupRouter(options: Partial<AccountSignupOptions> = {}) {
  const { key, dailyLimit, activationDays, sendEmail: transport, emailTimeoutMs, clock = () => new Date() } = { ...defaults, ...options };
  const send = createSendActivationLink(transport, process.env.BETTER_AUTH_URL ?? "http://localhost:3000", emailTimeoutMs);

  async function signUp(input: SignUpAccountInput) {
    const started = performance.now();
    let emailError: string | undefined;
    const result = await signUpAccount(input, {
      takeDailySlot, withSignupAccount, createSecret, hashSecret, clock, dayOf: salesCalendarDay, dailyLimit, activationDays,
      sendActivationLink: async (link) => {
        const sent = await send(link);
        if (!sent.success) emailError = sent.error.code;
        return sent;
      },
    });
    if (!result.success) {
      if (result.error.code === "SIGNUP_LIMIT_REACHED") log.warn({ event: "account_signup_limit_reached", limit: dailyLimit }, "account_signup_limit_reached");
      return result;
    }
    const userId = result.data.status === "account_exists" ? undefined : result.data.userId;
    if (emailError) log.error({ event: "email_account_activation_failed", userId, errorCode: emailError }, "email_account_activation_failed");
    log.info({ event: "account_signup_completed", userId, status: result.data.status, durationMs: Math.round(performance.now() - started) }, "account_signup_completed");
    return result;
  }

  return accountSignupRoutes({ key, signUp });
}

/** Where the stores of signed up accounts are created. */
const storeCountry: Country = country.code;

/** What the activation page shows when it opens. */
export const checkActivation = (token: string) => checkActivationLink({ token }, { findActivation, hashSecret, clock: () => new Date() });

/** Signs in with the headers of the activating request and answers Better Auth's cookies. */
async function signIn(headers: IncomingHttpHeaders, body: Readonly<{ email: string; password: string }>) {
  try {
    const signedIn = await auth.api.signInEmail({ body, headers: fromNodeHeaders(headers), returnHeaders: true });
    return ok(signedIn.headers.getSetCookie());
  } catch (cause) {
    log.error({ event: "account_activation_sign_in_failed", errorCode: "SIGN_IN_FAILED", err: cause }, "account_activation_sign_in_failed");
    return err({ code: "SIGN_IN_FAILED" as const, message: "Unable to sign in" });
  }
}

/** Never throws: the password is already saved, also when the connection drops with an error the team's read does not recognize. */
async function countInvitations(userId: UserId) {
  try {
    const invitations = await accountInvitations(userId);
    return invitations.success ? ok(invitations.data.length) : invitations;
  } catch (cause) {
    log.error({ event: "account_activation_invitations_failed", userId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "account_activation_invitations_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Invitations unavailable" });
  }
}

const activate = (input: ActivateAccountInput, headers: IncomingHttpHeaders) => activateAccount(input, {
  findActivation, hashSecret, hashPassword: hashNewPassword, withLockedActivation,
  countInvitations,
  createStore: registerCompany,
  signIn: (credentials) => signIn(headers, credentials),
  reportActivated: (activated) => log.info({ event: "account_activated", ...activated }, "account_activated"),
  storeCountry,
  clock: () => new Date(),
});

export const accountActivationRouter = accountActivationRoutes({ activate });
