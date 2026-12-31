import { z } from "zod";

const envSchema = z.object({
  META_APP_ID: z.string().regex(/^\d+$/).optional(),
  META_SIGNUP_CONFIGURATION_ID: z.string().regex(/^\d+$/).optional(),
  META_APP_SECRET: z.string().min(1).optional(),
  META_NOTICE_VERIFY_TOKEN: z.string().min(1).optional(),
  META_API_URL: z.url().default("https://graph.facebook.com"),
  META_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v27.0"),
  META_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

export type MetaEnv = Readonly<{
  /** Public: the signup window uses them. */
  appId: string | null;
  signupConfigurationId: string | null;
  apiVersion: string;
  /** Secrets, never logged or sent to the browser. */
  appSecret: string | null;
  noticeVerifyToken: string | null;
  apiUrl: string;
  timeoutMs: number;
}>;

/** Reads the `META_*` variables. An empty value counts as missing; a malformed one throws, so a misconfigured deploy fails at startup. */
export function readMetaEnv(env: Record<string, string | undefined>): MetaEnv {
  const parsed = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "" && value !== undefined)));
  return {
    appId: parsed.META_APP_ID ?? null,
    signupConfigurationId: parsed.META_SIGNUP_CONFIGURATION_ID ?? null,
    apiVersion: parsed.META_API_VERSION,
    appSecret: parsed.META_APP_SECRET ?? null,
    noticeVerifyToken: parsed.META_NOTICE_VERIFY_TOKEN ?? null,
    apiUrl: parsed.META_API_URL.replace(/\/+$/, ""),
    timeoutMs: parsed.META_TIMEOUT_MS,
  };
}
