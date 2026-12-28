import { err } from "@shared/functional";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { configuredSender as senderFrom } from "@core/src/shared/emails/infrastructure/configured-sender";

/** Read once. Importing this never throws: the worker runs without email; the web process requires it at startup. */
export const configuredSender = senderFrom(process.env);

export const sendEmail: SendEmail = configuredSender.success ? configuredSender.data : async () => err({ code: "EMAIL_SEND_FAILED", message: "Email is not configured" });

export function requireEmailConfiguration(): void {
  if (!configuredSender.success) throw new Error(configuredSender.error.message);
}
