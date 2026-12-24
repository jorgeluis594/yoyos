import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { UserId } from "@shared/identity";
import { emailAddressSchema } from "@core/src/features/users/application/account-links";
import { signUpAccount, type SignUpAccountDependencies } from "@core/src/features/users/application/sign-up-account";
import { parseAccountName, parseActivationSecret, parseSecretHash, parseSignupId, type AccountName, type SecretHash } from "@core/src/features/users/domain/account-activation";

const email = emailAddressSchema.parse("rosa@example.com");
const signupId = parseSignupId("3f2b8c1a-9d4e-4f6a-8b2c-1a2b3c4d5e6f");
const nameOf = (value: string): AccountName => {
  const parsed = parseAccountName(value);
  if (!parsed.success) throw new Error("name");
  return parsed.data;
};

function fake(options: { slot?: boolean; verified?: boolean; emailFails?: boolean } = {}) {
  const state = { accounts: 0, writes: 0, name: "", storeName: undefined as string | undefined, hash: undefined as SecretHash | undefined, sent: [] as string[] };
  let secrets = 0;
  const deps: SignUpAccountDependencies = {
    takeDailySlot: async () => ok(options.slot ?? true),
    withSignupAccount: async (_email, work) => {
      state.accounts = 1;
      return work({ userId: "user-1" as UserId, emailVerified: options.verified ?? false }, {
        replaceName: async (name) => { state.writes++; state.name = name; return ok(null); },
        discardPassword: async () => { state.writes++; return ok(null); },
        saveSignup: async (signup) => { state.writes++; state.hash = signup.secretHash; state.storeName = signup.storeName ?? state.storeName; return ok(signupId); },
      });
    },
    createSecret: () => parseActivationSecret(String(++secrets).padStart(43, "a")),
    hashSecret: (secret) => parseSecretHash(secret.slice(-1).padStart(64, "0")),
    sendActivationLink: async ({ token }) => { state.sent.push(token); return options.emailFails ? err({ code: "EMAIL_SEND_FAILED", message: "down" }) : ok(undefined); },
    clock: () => new Date("2026-12-24T12:00:00Z"),
    dayOf: () => "2026-12-24",
    dailyLimit: 50,
    activationDays: 3,
  };
  return { state, deps };
}

test("a signup of a verified account writes nothing and sends no email", async () => {
  const { state, deps } = fake({ verified: true });
  expect(await signUpAccount({ email, name: nameOf("Rosa Díaz") }, deps)).toEqual(ok({ status: "account_exists" }));
  expect(state.writes).toBe(0);
  expect(state.sent).toEqual([]);
});

test("a signup without a slot neither creates the account nor sends the email", async () => {
  const { state, deps } = fake({ slot: false });
  expect(await signUpAccount({ email }, deps)).toMatchObject({ success: false, error: { code: "SIGNUP_LIMIT_REACHED" } });
  expect(state.accounts).toBe(0);
  expect(state.sent).toEqual([]);
});

test("a repeated signup with only the email keeps both names and replaces the link", async () => {
  const { state, deps } = fake();
  await signUpAccount({ email, name: nameOf("Rosa Díaz"), storeName: nameOf("Kira Store") }, deps);
  const firstHash = state.hash;
  await signUpAccount({ email }, deps);
  expect(state).toMatchObject({ name: "Rosa Díaz", storeName: "Kira Store" });
  expect(state.hash).not.toBe(firstHash);
  expect(state.sent).toHaveLength(2);
  expect(state.sent[0]).not.toBe(state.sent[1]);
});

test("a signup answers email_not_sent when the email fails and leaves its link valid", async () => {
  const { state, deps } = fake({ emailFails: true });
  expect(await signUpAccount({ email }, deps)).toEqual(ok({ status: "email_not_sent", userId: "user-1" }));
  expect(state.hash).toBeDefined();
});
