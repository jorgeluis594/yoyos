import { render } from "@react-email/render";
import { createInstance } from "i18next";
import { I18nextProvider, useTranslation } from "react-i18next";
import resources from "@core/app/locales";
import { err } from "@shared/functional";
import type { EmailError, SendEmail } from "@core/src/shared/emails/application/send-email";
import { EmailButton, EmailText, EmailTitle } from "@core/src/shared/emails/components/email-content";
import { EmailLayout, emailPlainText } from "@core/src/shared/emails/components/email-layout";
import type { SendInvitation } from "@core/src/features/team/application/team-ports";

/** Initial value, adjustable: how long the invitation waits for the email before it is reported as not sent. */
const sendTimeoutMs = 10_000;

function InvitationEmail({ to, store, url }: Readonly<{ to: string; store: string; url: string }>) {
  const { t } = useTranslation();
  return <EmailLayout preview={t("emails.invitationPreview", { store })} category={t("emails.teamCategory")} fallbackUrl={url}>
    <EmailTitle>{t("emails.invitationTitle", { store })}</EmailTitle>
    <EmailText>{t("emails.invitationBody", { email: to })}</EmailText>
    <EmailButton href={url}>{t("emails.invitationAction", { store })}</EmailButton>
  </EmailLayout>;
}

/** The address of the invitation page, in the language of the email. The link is not a key: the verified email is. */
const invitationsUrl = (origin: string, language: "es" | "pt") => new URL(language === "pt" ? "/pt-BR/invitations" : "/invitations", origin).toString();

export function createSendInvitation(sendEmail: SendEmail, origin: string, timeoutMs = sendTimeoutMs): SendInvitation {
  return async ({ invitation, companyName, language }) => {
    const url = invitationsUrl(origin, language);
    let message;
    try {
      const i18n = createInstance();
      await i18n.init({ lng: language, resources, interpolation: { escapeValue: false } });
      const html = await render(<I18nextProvider i18n={i18n}><InvitationEmail to={invitation.email} store={companyName} url={url} /></I18nextProvider>);
      message = { to: invitation.email, subject: i18n.t("emails.invitationSubject", { store: companyName }), html, text: emailPlainText(html),
        idempotencyKey: `team-invitation:${invitation.id}:${invitation.sentAt.getTime()}` };
    } catch {
      return err<EmailError>({ code: "EMAIL_RENDER_FAILED", message: "Unable to render invitation email" });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The email may still arrive after the wait: it carries no key, so nothing breaks.
    const late = new Promise<ReturnType<typeof err<EmailError>>>((resolve) => { timer = setTimeout(() => resolve(err({ code: "EMAIL_SEND_FAILED", message: "Invitation email timed out" })), timeoutMs); });
    try { return await Promise.race([sendEmail(message), late]); }
    catch { return err<EmailError>({ code: "EMAIL_SEND_FAILED", message: "Unable to send invitation email" }); }
    finally { clearTimeout(timer); }
  };
}
