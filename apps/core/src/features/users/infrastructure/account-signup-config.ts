import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";

const minimumKeyLength = 32;

// Initial values from the technical design (section 2); all are adjustable through the environment.
const signupEnvSchema = z.object({
  ACCOUNT_SIGNUP_KEY: z.string().default(""),
  ACCOUNT_SIGNUPS_PER_DAY: z.coerce.number().int().positive().default(50),
  ACCOUNT_ACTIVATION_DAYS: z.coerce.number().int().positive().default(3),
});

const parsed = signupEnvSchema.parse(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined && value !== "")));

/** An empty or weak key leaves the operation off, so a weak key is never accepted. */
function usableKey(key: string): string {
  if (!key || key.length >= minimumKeyLength) return key;
  log.error({ event: "account_signup_key_invalid", errorCode: "ACCOUNT_SIGNUP_KEY_TOO_SHORT" }, "account_signup_key_invalid");
  return "";
}

export const accountSignupConfig = {
  key: usableKey(parsed.ACCOUNT_SIGNUP_KEY),
  dailyLimit: parsed.ACCOUNT_SIGNUPS_PER_DAY,
  activationDays: parsed.ACCOUNT_ACTIVATION_DAYS,
} as const;
