import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";

const envSchema = z.object({
  MESSAGING_CONNECTION_TOKEN_KEY: z.string().optional(),
});

export type MessagingConnectionKeyProblem = "missing" | "wrong_length";
export type MessagingConnectionEnv = Readonly<{ tokenKey: Buffer | null; keyProblem: MessagingConnectionKeyProblem | null }>;

/** Reads the environment as plain data. A missing or wrong-length key leaves connecting unconfigured without stopping the startup. */
export function readMessagingConnectionEnv(env: Record<string, string | undefined>): MessagingConnectionEnv {
  const parsed = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "" && value !== undefined)));
  const key = parsed.MESSAGING_CONNECTION_TOKEN_KEY ? Buffer.from(parsed.MESSAGING_CONNECTION_TOKEN_KEY, "base64") : null;
  const keyProblem: MessagingConnectionKeyProblem | null = key === null ? "missing" : key.length === 32 ? null : "wrong_length";
  return { tokenKey: keyProblem === null ? key : null, keyProblem };
}

// Read once at startup.
export const messagingConnectionEnv: MessagingConnectionEnv = readMessagingConnectionEnv(process.env);
// A missing key is the feature not configured; a malformed one is a mistake to report. The value is never logged.
if (messagingConnectionEnv.keyProblem === "wrong_length") {
  log.error({ event: "messaging_connection_token_key_invalid", variable: "MESSAGING_CONNECTION_TOKEN_KEY", reason: messagingConnectionEnv.keyProblem }, "messaging_connection_token_key_invalid");
}
