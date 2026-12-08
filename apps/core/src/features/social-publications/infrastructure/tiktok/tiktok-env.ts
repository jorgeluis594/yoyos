import { z } from "zod";

const positive = (initial: number) => z.coerce.number().int().positive().default(initial);
const envSchema = z.object({
  TIKTOK_CLIENT_KEY: z.string().min(1).optional(),
  TIKTOK_CLIENT_SECRET: z.string().min(1).optional(),
  TIKTOK_REDIRECT_URI: z.url().default("https://app.yoyos.lat/tiktok/callback"),
  TIKTOK_AUTH_URL: z.url().default("https://www.tiktok.com/v2/auth/authorize/"),
  TIKTOK_API_URL: z.url().default("https://open.tiktokapis.com"),
  TIKTOK_TIMEOUT_MS: positive(10_000),
  TIKTOK_MIN_CALL_INTERVAL_MS: positive(250),
});

export type TikTokEnv = Readonly<{
  /** Both are required for the adapter; an empty value counts as unset. Never logged or returned. */
  clientKey: string | null;
  clientSecret: string | null;
  redirectUri: string;
  authUrl: string;
  apiUrl: string;
  timeoutMs: number;
  minCallIntervalMs: number;
}>;

/** Reads the `TIKTOK_*` variables as plain data. A malformed value throws, so a misconfigured deploy fails at startup. */
export function readTikTokEnv(env: Record<string, string | undefined>): TikTokEnv {
  const parsed = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "" && value !== undefined)));
  return {
    clientKey: parsed.TIKTOK_CLIENT_KEY ?? null,
    clientSecret: parsed.TIKTOK_CLIENT_SECRET ?? null,
    redirectUri: parsed.TIKTOK_REDIRECT_URI,
    authUrl: parsed.TIKTOK_AUTH_URL,
    apiUrl: parsed.TIKTOK_API_URL.replace(/\/+$/, ""),
    timeoutMs: parsed.TIKTOK_TIMEOUT_MS,
    minCallIntervalMs: parsed.TIKTOK_MIN_CALL_INTERVAL_MS,
  };
}
