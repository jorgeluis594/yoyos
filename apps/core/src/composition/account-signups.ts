import { limaCalendarDay } from "@shared/orders-date";
import { log } from "@core/src/shared/infrastructure/logger";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { sendEmail } from "@core/src/shared/emails/composition";
import { signUpAccount, type SignUpAccountInput } from "@core/src/features/users/application/sign-up-account";
import { accountSignupConfig } from "@core/src/features/users/infrastructure/account-signup-config";
import { takeDailySlot, withSignupAccount } from "@core/src/features/users/infrastructure/account-signup-repository";
import { createSecret, hashSecret } from "@core/src/features/users/infrastructure/activation-secret";
import { createSendActivationLink } from "@core/src/features/users/infrastructure/emails/activation-email";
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
      takeDailySlot, withSignupAccount, createSecret, hashSecret, clock, dayOf: limaCalendarDay, dailyLimit, activationDays,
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
