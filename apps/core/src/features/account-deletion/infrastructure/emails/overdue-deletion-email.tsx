import { render } from "@react-email/render";
import { createInstance } from "i18next";
import { err, ok } from "@shared/functional";
import resources from "@core/app/locales";
import type { NotifyOverdueDeletions } from "@core/src/features/account-deletion/application/alert-overdue-company-deletions";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { sendEmailWithin } from "@core/src/shared/emails/application/send-email-within";
import { EmailDetails, EmailText, EmailTitle } from "@core/src/shared/emails/components/email-content";
import { EmailLayout, emailPlainText } from "@core/src/shared/emails/components/email-layout";
import { log } from "@core/src/shared/infrastructure/logger";

/** Initial value, adjustable: how long the alert email may take. */
const sendTimeoutMs = 10_000;

/** The founder's alert, in Spanish: each company's id and date, never its name. */
export function createNotifyOverdueDeletions(sendEmail: SendEmail, to: string, timeoutMs = sendTimeoutMs): NotifyOverdueDeletions {
  const notSent = (message: string) => err({ code: "ALERT_NOT_SENT" as const, message });
  return async (companies, idempotencyKey) => {
    let message;
    try {
      const i18n = createInstance();
      await i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
      const t = i18n.getFixedT("es");
      const subject = t("companyDeletionAlert.subject", { total: companies.length });
      const rows = companies.map(({ companyId, requestedAt }) => ({
        label: companyId, value: t("companyDeletionAlert.markedOn", { date: requestedAt.toISOString().slice(0, 10) }),
      }));
      const html = await render(<EmailLayout preview={subject} category={t("companyDeletionAlert.category")}>
        <EmailTitle>{subject}</EmailTitle>
        <EmailText>{t("companyDeletionAlert.intro")}</EmailText>
        <EmailDetails rows={rows} />
      </EmailLayout>);
      message = { to, subject, html, text: emailPlainText(html), idempotencyKey };
    } catch (cause) {
      log.warn({ event: "company_deletion_alert_render_failed", err: cause }, "company_deletion_alert_render_failed");
      return notSent("Unable to render the alert email");
    }
    const sent = await sendEmailWithin(sendEmail, message, timeoutMs);
    return sent.success ? ok(null) : notSent(sent.error.message);
  };
}
