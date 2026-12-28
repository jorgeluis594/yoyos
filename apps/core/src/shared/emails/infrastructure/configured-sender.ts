import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { createResendEmailSender, createSmtpEmailSender } from "@core/src/shared/emails/infrastructure/senders";

export type EmailMisconfigured = Readonly<{ code: "EMAIL_MISCONFIGURED"; message: string }>;

const senderSchema = z.string().trim().min(1).refine((value) => /^[^<>]*<[^<>\s@]+@[^<>\s@]+>$/.test(value));
const misconfigured = (message: string) => err({ code: "EMAIL_MISCONFIGURED" as const, message });

/** The sender the email variables describe, or why there is none. */
export function configuredSender(env: Record<string, string | undefined>): Result<SendEmail, EmailMisconfigured> {
  const transport = env.EMAIL_TRANSPORT ?? (env.NODE_ENV === "production" ? "resend" : "smtp");
  const from = senderSchema.safeParse(env.EMAIL_FROM ?? (transport === "smtp" ? "Yoyos <cuentas@yoyos.test>" : ""));
  if (!from.success) return misconfigured("EMAIL_FROM must be a valid sender name and address");
  if (transport === "resend") {
    if (!env.RESEND_API_KEY) return misconfigured("RESEND_API_KEY is required when EMAIL_TRANSPORT=resend");
    return ok(createResendEmailSender(env.RESEND_API_KEY, from.data));
  }
  if (transport === "smtp") {
    const host = env.SMTP_HOST ?? (env.NODE_ENV === "production" ? "" : "localhost");
    const port = Number(env.SMTP_PORT ?? 1025);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return misconfigured("SMTP_HOST and a valid SMTP_PORT are required when EMAIL_TRANSPORT=smtp");
    return ok(createSmtpEmailSender(host, port, from.data));
  }
  return misconfigured("EMAIL_TRANSPORT must be resend or smtp");
}
