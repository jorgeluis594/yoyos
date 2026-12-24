import { randomUUID } from "node:crypto";
import { render } from "@react-email/render";
import { createInstance } from "i18next";
import { I18nextProvider, useTranslation } from "react-i18next";
import resources from "@core/app/locales";
import { err, ok } from "@shared/functional";
import type { EmailError, SendEmail } from "@core/src/shared/emails/application/send-email";
import { sendEmailWithin } from "@core/src/shared/emails/application/send-email-within";
import { EmailButton, EmailDetails, EmailText, EmailTitle } from "@core/src/shared/emails/components/email-content";
import { EmailLayout, emailPlainText } from "@core/src/shared/emails/components/email-layout";
import type { SignUpAccountDependencies } from "@core/src/features/users/application/sign-up-account";

/** Initial value, adjustable: how long a signup waits for the email before it is reported as not sent. */
const sendTimeoutMs = 10_000;

/** Carries no received name: whoever signs an address up does not choose what its owner reads. */
function ActivationEmail({ to, url, days }: Readonly<{ to: string; url: string; days: number }>) {
  const { t } = useTranslation();
  return <EmailLayout preview={t("emails.activationPreview")} category={t("emails.accountCategory")} fallbackUrl={url}>
    <EmailTitle>{t("emails.activationTitle")}</EmailTitle>
    <EmailText>{t("emails.activationBody")}</EmailText>
    <EmailDetails rows={[
      { label: t("emails.verificationEmailLabel"), value: to },
      { label: t("emails.verificationExpiryLabel"), value: t("emails.activationExpiryValue", { count: days }) },
    ]} />
    <EmailButton href={url}>{t("emails.activationAction")}</EmailButton>
  </EmailLayout>;
}

/** The address of the activation page. It has no locale segment, which is Spanish. */
function activationUrl(origin: string, token: string): string {
  const url = new URL("/activate-account", origin);
  url.searchParams.set("token", token);
  return url.toString();
}

export function createSendActivationLink(sendEmail: SendEmail, origin: string, timeoutMs = sendTimeoutMs): SignUpAccountDependencies["sendActivationLink"] {
  return async ({ to, token, days }) => {
    const url = activationUrl(origin, token);
    let message;
    try {
      const i18n = createInstance();
      await i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
      const html = await render(<I18nextProvider i18n={i18n}><ActivationEmail to={to} url={url} days={days} /></I18nextProvider>);
      message = { to, subject: i18n.t("emails.activationSubject"), html, text: emailPlainText(html), idempotencyKey: `account-activation:${randomUUID()}` };
    } catch {
      return err<EmailError>({ code: "EMAIL_RENDER_FAILED", message: "Unable to render activation email" });
    }
    const sent = await sendEmailWithin(sendEmail, message, timeoutMs);
    return sent.success ? ok(undefined) : sent;
  };
}
