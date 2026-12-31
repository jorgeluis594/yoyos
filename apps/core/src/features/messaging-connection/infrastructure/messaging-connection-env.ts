import { z } from "zod";

const envSchema = z.object({
  MESSAGING_CONNECTION_TOKEN_KEY: z.string()
    .refine((value) => Buffer.from(value, "base64").length === 32, "MESSAGING_CONNECTION_TOKEN_KEY must be 32 bytes in base64")
    .optional(),
});

export type MessagingConnectionEnv = Readonly<{ tokenKey: Buffer | null }>;

/** An empty value counts as missing and leaves connecting unconfigured; a malformed one throws, so the startup stops. The value is never logged. */
export function readMessagingConnectionEnv(env: Record<string, string | undefined>): MessagingConnectionEnv {
  const parsed = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "" && value !== undefined)));
  return { tokenKey: parsed.MESSAGING_CONNECTION_TOKEN_KEY ? Buffer.from(parsed.MESSAGING_CONNECTION_TOKEN_KEY, "base64") : null };
}
