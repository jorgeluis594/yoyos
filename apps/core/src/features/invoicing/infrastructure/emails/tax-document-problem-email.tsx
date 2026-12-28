import { render } from "@react-email/render";
import { createInstance } from "i18next";
import { I18nextProvider, useTranslation } from "react-i18next";
import resources from "@core/app/locales";
import { err, ok } from "@shared/functional";
import type { SendEmail } from "@core/src/shared/emails/application/send-email";
import { sendEmailWithin } from "@core/src/shared/emails/application/send-email-within";
import { EmailDetails, EmailNote, EmailTitle } from "@core/src/shared/emails/components/email-content";
import { EmailLayout, emailPlainText } from "@core/src/shared/emails/components/email-layout";
import { describeTaxDocumentProblem, reportCommand, taxDocumentName, type ProblemTranslate } from "@core/src/features/invoicing/application/describe-tax-document-problem";
import type { NotifyTaxDocumentProblem, TaxDocumentProblemNotice } from "@core/src/features/invoicing/application/send-tax-submission-alerts";

/** Initial value, adjustable: how long one alert email may take. */
const sendTimeoutMs = 10_000;

const subjectOf = (notice: TaxDocumentProblemNotice, t: ProblemTranslate) => t("taxDocumentProblems.email.subject",
  { document: taxDocumentName(notice, t), state: t(`taxDocumentProblems.email.states.${notice.cause.kind}`), company: notice.companyName });

function TaxDocumentProblemEmail({ notice }: Readonly<{ notice: TaxDocumentProblemNotice }>) {
  // The shared rows name their keys as plain strings.
  const t = useTranslation().t as unknown as ProblemTranslate;
  const subject = subjectOf(notice, t);
  return <EmailLayout preview={subject} category={t("taxDocumentProblems.email.category")}>
    <EmailTitle>{subject}</EmailTitle>
    <EmailDetails rows={describeTaxDocumentProblem(notice, t)} />
    <EmailNote>{t("taxDocumentProblems.email.command")}</EmailNote>
    <EmailNote>{reportCommand(notice.companyId)}</EmailNote>
  </EmailLayout>;
}

/** The founder's alert, in Spanish. It carries no buyer data, amounts or provider text. */
export function createNotifyTaxDocumentProblem(sendEmail: SendEmail, to: string, timeoutMs = sendTimeoutMs): NotifyTaxDocumentProblem {
  const notSent = (message: string) => err({ code: "ALERT_NOT_SENT" as const, message });
  return async (notice, idempotencyKey) => {
    let message;
    try {
      const i18n = createInstance();
      await i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
      const html = await render(<I18nextProvider i18n={i18n}><TaxDocumentProblemEmail notice={notice} /></I18nextProvider>);
      message = { to, subject: subjectOf(notice, i18n.getFixedT("es") as unknown as ProblemTranslate), html, text: emailPlainText(html), idempotencyKey };
    } catch {
      return notSent("Unable to render the alert email");
    }
    const sent = await sendEmailWithin(sendEmail, message, timeoutMs);
    return sent.success ? ok(null) : notSent(sent.error.message);
  };
}
