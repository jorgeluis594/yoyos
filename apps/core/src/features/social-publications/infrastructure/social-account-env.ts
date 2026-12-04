import { z } from "zod";

const positive = (initial: number) => z.coerce.number().int().positive().default(initial);
const nonNegative = (initial: number) => z.coerce.number().int().min(0).default(initial);
const envSchema = z.object({
  SOCIAL_ACCOUNT_TOKEN_KEY: z.string().optional(),
  SOCIAL_CONNECT_REQUEST_SECONDS: positive(600),
  SOCIAL_IMPORT_CRON: z.string().min(1).default("0 6 * * *"),
  SOCIAL_IMPORT_RETRIES: nonNegative(3),
  SOCIAL_IMPORT_RETRY_DELAY_SECONDS: positive(1_200),
});

export type SocialAccountKeyProblem = "missing" | "wrong_length";
export type SocialAccountEnv = Readonly<{
  tokenKey: Buffer | null;
  keyProblem: SocialAccountKeyProblem | null;
  connectRequestSeconds: number;
  import: Readonly<{ cron: string; retries: number; retryDelaySeconds: number }>;
}>;

/**
 * Reads the environment as plain data. A malformed number throws, so a misconfigured deploy fails at startup.
 * A missing or wrong-length key leaves connecting unconfigured and imports failing retryably (`TOKEN_KEY_MISSING`); the value is never logged.
 */
export function readSocialAccountEnv(env: Record<string, string | undefined>): SocialAccountEnv {
  const parsed = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "" && value !== undefined)));
  const key = parsed.SOCIAL_ACCOUNT_TOKEN_KEY ? Buffer.from(parsed.SOCIAL_ACCOUNT_TOKEN_KEY, "base64") : null;
  const keyProblem: SocialAccountKeyProblem | null = key === null ? "missing" : key.length === 32 ? null : "wrong_length";
  return {
    tokenKey: keyProblem === null ? key : null,
    keyProblem,
    connectRequestSeconds: parsed.SOCIAL_CONNECT_REQUEST_SECONDS,
    import: { cron: parsed.SOCIAL_IMPORT_CRON, retries: parsed.SOCIAL_IMPORT_RETRIES, retryDelaySeconds: parsed.SOCIAL_IMPORT_RETRY_DELAY_SECONDS },
  };
}

// Read once at startup.
export const socialAccountEnv: SocialAccountEnv = readSocialAccountEnv(process.env);
