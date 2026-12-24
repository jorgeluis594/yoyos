import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";

const dayMs = 24 * 60 * 60 * 1000;

const signupIdSchema = z.uuid().brand<"SignupId">();
/** 32 random bytes as base64url. */
const activationSecretSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/).brand<"ActivationSecret">();
const secretHashSchema = z.string().regex(/^[0-9a-f]{64}$/).brand<"SecretHash">();
const activationTokenSchema = z.string().brand<"ActivationToken">();
/** A person's or a store's name: both have the same rule. PostgreSQL text cannot hold a NUL character. */
const accountNameSchema = z.string().trim().min(1).max(120).refine((value) => !value.includes("\0")).brand<"AccountName">();
/** Not trimmed, and measured as Better Auth measures it. */
const newPasswordSchema = z.string().min(8).max(128).brand<"NewPassword">();

const passwordHashSchema = z.string().min(1).brand<"PasswordHash">();

export type PasswordHash = z.infer<typeof passwordHashSchema>;
export type SignupId = z.infer<typeof signupIdSchema>;
export type ActivationSecret = z.infer<typeof activationSecretSchema>;
export type SecretHash = z.infer<typeof secretHashSchema>;
export type ActivationToken = z.infer<typeof activationTokenSchema>;
export type AccountName = z.infer<typeof accountNameSchema>;
export type NewPassword = z.infer<typeof newPasswordSchema>;

export type InvalidToken = Readonly<{ code: "INVALID_TOKEN"; message: string }>;
export type InvalidName = Readonly<{ code: "INVALID_NAME"; message: string }>;
export type InvalidPassword = Readonly<{ code: "INVALID_PASSWORD"; message: string }>;

export const parseSignupId = (value: string): SignupId => signupIdSchema.parse(value);
export const parseActivationSecret = (value: string): ActivationSecret => activationSecretSchema.parse(value);
export const parseSecretHash = (value: string): SecretHash => secretHashSchema.parse(value);
export const parsePasswordHash = (value: string): PasswordHash => passwordHashSchema.parse(value);

/** The only format of the link: the signup's id, a point and the secret. */
export const formatActivationToken = (id: SignupId, secret: ActivationSecret): ActivationToken => activationTokenSchema.parse(`${id}.${secret}`);

export function parseActivationToken(value: string): Result<Readonly<{ signupId: SignupId; secret: ActivationSecret }>, InvalidToken> {
  const [id, secret, ...rest] = value.split(".");
  const signupId = signupIdSchema.safeParse(id);
  const parsedSecret = activationSecretSchema.safeParse(secret);
  return rest.length === 0 && signupId.success && parsedSecret.success
    ? ok({ signupId: signupId.data, secret: parsedSecret.data })
    : err({ code: "INVALID_TOKEN", message: "Invalid activation token" });
}

export function parseAccountName(value: string): Result<AccountName, InvalidName> {
  const parsed = accountNameSchema.safeParse(value);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_NAME", message: "Invalid name" });
}

export function parseNewPassword(value: string): Result<NewPassword, InvalidPassword> {
  const parsed = newPasswordSchema.safeParse(value);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_PASSWORD", message: "Invalid password" });
}

export type ActivationRecord = Readonly<{
  userId: UserId;
  email: string;
  name: string;
  emailVerified: boolean;
  hasPassword: boolean;
  storeName: AccountName | null;
  secretHash: SecretHash;
  expiresAt: Date;
}>;

/** An active account can sign in: its email is verified and it has a password. */
export const isAccountActive = (account: Readonly<{ emailVerified: boolean; hasPassword: boolean }>): boolean => account.emailVerified && account.hasPassword;

export function activationLinkState(record: ActivationRecord, secretHash: SecretHash, now: Date): "active" | "unusable" | "usable" {
  if (isAccountActive(record)) return "active";
  return record.secretHash !== secretHash || record.expiresAt.getTime() <= now.getTime() ? "unusable" : "usable";
}

export const activationExpiry = (now: Date, days: number): Date => new Date(now.getTime() + days * dayMs);
