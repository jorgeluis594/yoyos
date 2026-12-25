import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { EmailError } from "@core/src/shared/emails/application/send-email";
import type { EmailAddress } from "@core/src/features/users/application/account-links";
import { activationExpiry, formatActivationToken, type AccountName, type ActivationSecret, type ActivationToken, type SecretHash, type SignupId } from "@core/src/features/users/domain/account-activation";

export type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type SignUpAccountInput = Readonly<{ email: EmailAddress; name?: AccountName; storeName?: AccountName }>;
export type SignUpAccountOutcome = Readonly<{ status: "email_sent" | "email_not_sent"; userId: UserId }> | Readonly<{ status: "account_exists" }>;
export type SignUpAccountError = Unavailable | Readonly<{ code: "SIGNUP_LIMIT_REACHED"; message: string }>;

export type SignupAccount = Readonly<{ userId: UserId; emailVerified: boolean }>;
export type SignupWrites = Readonly<{
  replaceName: (name: AccountName) => Promise<Result<null, Unavailable>>;
  discardPassword: () => Promise<Result<null, Unavailable>>;
  /** One row per account: an omitted store name keeps the previous one. Returns the stable id. */
  saveSignup: (signup: Readonly<{ secretHash: SecretHash; expiresAt: Date; storeName?: AccountName }>) => Promise<Result<SignupId, Unavailable>>;
}>;

export type SignUpAccountDependencies = Readonly<{
  takeDailySlot: (day: string, limit: number) => Promise<Result<boolean, Unavailable>>;
  /** Creates the account when missing, locks it and runs `work` in the same transaction. */
  withSignupAccount: <T>(email: EmailAddress, work: (account: SignupAccount, writes: SignupWrites) => Promise<Result<T, Unavailable>>) => Promise<Result<T, Unavailable>>;
  createSecret: () => ActivationSecret;
  hashSecret: (secret: ActivationSecret) => SecretHash;
  sendActivationLink: (input: Readonly<{ to: EmailAddress; token: ActivationToken; days: number }>) => Promise<Result<void, EmailError>>;
  clock: () => Date;
  dayOf: (now: Date) => string;
  dailyLimit: number;
  activationDays: number;
}>;

type Issued = Readonly<{ userId: UserId; signupId: SignupId }>;

/** Creates or reuses an account that cannot sign in and emails it a new activation link; a verified account is left untouched. */
export async function signUpAccount(input: SignUpAccountInput, deps: SignUpAccountDependencies): Promise<Result<SignUpAccountOutcome, SignUpAccountError>> {
  const now = deps.clock();
  const slot = await deps.takeDailySlot(deps.dayOf(now), deps.dailyLimit);
  if (!slot.success) return slot;
  if (!slot.data) return err({ code: "SIGNUP_LIMIT_REACHED", message: "Daily signup limit reached" });
  const secret = deps.createSecret();
  const saved = await deps.withSignupAccount<Issued | null>(input.email, async (account, writes) => {
    if (account.emailVerified) return ok(null);
    if (input.name !== undefined) {
      const named = await writes.replaceName(input.name);
      if (!named.success) return named;
    }
    const discarded = await writes.discardPassword();
    if (!discarded.success) return discarded;
    const signup = await writes.saveSignup({ secretHash: deps.hashSecret(secret), expiresAt: activationExpiry(now, deps.activationDays), storeName: input.storeName });
    return signup.success ? ok({ userId: account.userId, signupId: signup.data }) : signup;
  });
  if (!saved.success) return saved;
  if (!saved.data) return ok({ status: "account_exists" });
  // After commit: no transaction is open during the send, and the link is already valid if it fails.
  const sent = await deps.sendActivationLink({ to: input.email, token: formatActivationToken(saved.data.signupId, secret), days: deps.activationDays });
  return ok({ status: sent.success ? "email_sent" : "email_not_sent", userId: saved.data.userId });
}
