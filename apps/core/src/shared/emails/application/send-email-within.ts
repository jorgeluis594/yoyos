import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { EmailError, EmailMessage, SendEmail } from "@core/src/shared/emails/application/send-email";

/**
 * Sends and waits at most `timeoutMs`: a late or thrown send is answered as failed. A late email may still arrive,
 * so only emails that stay valid either way use this.
 */
export async function sendEmailWithin(sendEmail: SendEmail, message: EmailMessage, timeoutMs: number): Promise<Result<Readonly<{ emailId: string }>, EmailError>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ReturnType<typeof err<EmailError>>>((resolve) => { timer = setTimeout(() => resolve(err({ code: "EMAIL_SEND_FAILED", message: "Email send timed out" })), timeoutMs); });
  try { return await Promise.race([sendEmail(message), late]); }
  catch { return err<EmailError>({ code: "EMAIL_SEND_FAILED", message: "Unable to send email" }); }
  finally { clearTimeout(timer); }
}
