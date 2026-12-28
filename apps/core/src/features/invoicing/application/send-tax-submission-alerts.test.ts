import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, SaleDocumentId, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { sendTaxSubmissionAlerts, type NewTaxSubmissionAlert, type NotifyTaxDocumentProblem, type PendingTaxSubmissionAlert, type SendTaxSubmissionAlertsDeps, type TaxDocumentProblemNotice } from "@core/src/features/invoicing/application/send-tax-submission-alerts";
import { createNotifyTaxDocumentProblem } from "@core/src/features/invoicing/infrastructure/emails/tax-document-problem-email";
import type { EmailMessage } from "@core/src/shared/emails/application/send-email";

const t0 = new Date("2026-12-26T23:04:00Z");
const company = "11111111-1111-4111-8111-111111111111" as CompanyId;
const other = "22222222-2222-4222-8222-222222222222" as CompanyId;
type Alert = PendingTaxSubmissionAlert & { status: string };

const unconfirmed = (id: string, companyId = company): TaxSubmission => ({ saleDocumentId: id as SaleDocumentId, companyId, status: "unconfirmed", unconfirmedAt: t0, failureReason: "no_response",
  document: { orderId: `order-${id}` as OrderId, kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber } } as unknown as TaxSubmission);
const rejectedOf = (submission: TaxSubmission): TaxSubmission => ({ ...submission, status: "rejected", rejectedAt: t0, issuedAt: null, reason: "provider_rejected", providerMessage: "RUC 20601234567 no habido", failureReason: null } as TaxSubmission);

function world(submissions: TaxSubmission[], options: Readonly<{ notify?: boolean; unreadable?: number; failFor?: CompanyId; maxAttempts?: number }> = {}) {
  const alerts: Alert[] = [];
  const sent: Array<{ notice: TaxDocumentProblemNotice; key: string }> = [];
  const logs: Array<{ level: string; fields: Record<string, unknown> }> = [];
  const script = { fail: false, submissions, notify: options.notify ?? true };
  const record = (level: string) => (fields: Readonly<Record<string, unknown>>) => { logs.push({ level, fields: { ...fields } }); };
  const notify: NotifyTaxDocumentProblem = async (notice, key) => {
    sent.push({ notice, key });
    return script.fail ? err({ code: "ALERT_NOT_SENT", message: "down" }) : ok(null);
  };
  const kindOf = (submission: TaxSubmission) => submission.status === "rejected" ? "rejected" : "unconfirmed";
  const deps = (): SendTaxSubmissionAlertsDeps => ({
    listCompaniesWithDueAlerts: async () => ok([...new Set(script.submissions.map((submission) => submission.companyId))]),
    findUnrecordedProblems: async (companyId) => {
      if (companyId === options.failFor) throw new Error("boom");
      return ok({ unreadable: options.unreadable ?? 0, submissions: script.submissions.filter((submission) => submission.companyId === companyId
        && !alerts.some((alert) => alert.saleDocumentId === submission.saleDocumentId && alert.cause.kind === kindOf(submission))) });
    },
    recordAlerts: async (companyId, added: readonly NewTaxSubmissionAlert[]) => {
      for (const alert of added) alerts.push({ ...alert, companyId, status: "pending", attempts: 0, orderId: `order-${alert.saleDocumentId}` as OrderId, kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber });
      return ok(null);
    },
    findPendingAlerts: async (companyId, limit) => ok(alerts.filter((alert) => alert.companyId === companyId && alert.status === "pending").slice(0, limit).map((alert) => ({ ...alert }))),
    findCompanyName: async () => ok("Boutique Carla"),
    findOrderNumbers: async (_companyId, ids) => ok(new Map(ids.map((id) => [id, 1042]))),
    notifyProblem: script.notify ? notify : null,
    settleAlert: async (settled, next) => {
      const alert = alerts.find((candidate) => candidate.saleDocumentId === settled.saleDocumentId && candidate.cause.kind === settled.cause.kind && candidate.status === "pending");
      if (alert) Object.assign(alert, next);
      return ok(null);
    },
    limits: { maxAttempts: options.maxAttempts ?? 5, perCompany: 20, startCutoffMs: 40_000 },
    log: { info: record("info"), warn: record("warn"), error: record("error") },
    clock: () => t0,
  });
  const run = () => sendTaxSubmissionAlerts(new AbortController().signal, deps());
  return { alerts, sent, logs, script, run, deps };
}

test("a problem is recorded once and sent once across several runs", async () => {
  const it = world([unconfirmed("d1")]);
  for (let pass = 0; pass < 3; pass += 1) await it.run();
  expect(it.alerts).toHaveLength(1);
  expect(it.alerts[0]).toMatchObject({ status: "sent", attempts: 1, startedAt: t0, cause: { kind: "unconfirmed", reason: "no_response" } });
  expect(it.sent.map((entry) => entry.key)).toEqual(["tax-submission-alert:d1:unconfirmed"]);
  expect(it.sent[0]!.notice).toMatchObject({ companyName: "Boutique Carla", orderNumber: 1042 });
  expect(it.logs.filter((entry) => entry.fields.event === "tax_submission_alert_sent")).toHaveLength(1);
});

test("a document in doubt that is later rejected sends a second alert", async () => {
  const it = world([unconfirmed("d1")]);
  await it.run();
  it.script.submissions = [rejectedOf(unconfirmed("d1"))];
  await it.run();
  await it.run();
  expect(it.sent.map((entry) => entry.key)).toEqual(["tax-submission-alert:d1:unconfirmed", "tax-submission-alert:d1:rejected"]);
});

test("a failed email is retried with the same key and stops after the last attempt with one error", async () => {
  const it = world([unconfirmed("d1")]);
  it.script.fail = true;
  for (let pass = 0; pass < 8; pass += 1) await it.run();
  expect(it.sent).toHaveLength(5);
  expect(new Set(it.sent.map((entry) => entry.key))).toEqual(new Set(["tax-submission-alert:d1:unconfirmed"]));
  expect(it.alerts[0]).toMatchObject({ status: "failed", attempts: 5 });
  expect(it.logs.filter((entry) => entry.level === "error")).toEqual([expect.objectContaining({ fields: expect.objectContaining({ event: "tax_submission_alert_failed", attempts: 5, errorCode: "ALERT_NOT_SENT" }) })]);
  expect(it.logs.filter((entry) => entry.fields.event === "tax_submission_alert_not_sent")).toHaveLength(4);
});

test("without a recipient the alerts are recorded, nothing is sent, and they go out once it is configured", async () => {
  const it = world([unconfirmed("d1")], { notify: false });
  await it.run();
  await it.run();
  expect(it.alerts).toEqual([expect.objectContaining({ status: "pending", attempts: 0 })]);
  expect(it.sent).toHaveLength(0);
  it.script.notify = true;
  await it.run();
  expect(it.sent).toHaveLength(1);
  expect(it.alerts[0]).toMatchObject({ status: "sent" });
});

test("a stored row that cannot be read does not stop the other alerts of its company", async () => {
  const it = world([unconfirmed("d1")], { unreadable: 1 });
  expect(await it.run()).toMatchObject({ success: true });
  expect(it.sent).toHaveLength(1);
});

test("one company that cannot be read does not stop the alerts of the others", async () => {
  const it = world([unconfirmed("d1", company), unconfirmed("d2", other)], { failFor: company });
  expect(await it.run()).toMatchObject({ success: true });
  expect(it.sent.map((entry) => entry.notice.companyId)).toEqual([other]);
  expect(it.logs).toContainEqual(expect.objectContaining({ level: "error", fields: expect.objectContaining({ event: "tax_submission_alerts_run_failed", companyId: company }) }));
});

test("no send starts after the cutoff or once the job is aborted", async () => {
  const late = world([unconfirmed("d1"), unconfirmed("d2")]);
  let now = t0.getTime();
  const deps = late.deps();
  await sendTaxSubmissionAlerts(new AbortController().signal, { ...deps, clock: () => new Date(now), notifyProblem: async (notice, key) => { now += 41_000; return deps.notifyProblem!(notice, key); } });
  expect(late.sent).toHaveLength(1);
  const aborted = world([unconfirmed("d1")]);
  await sendTaxSubmissionAlerts(AbortSignal.abort(), aborted.deps());
  expect(aborted.sent).toHaveLength(0);
});

test("the email carries company, order, number, reason, time and command, and never the provider's text", async () => {
  const messages: EmailMessage[] = [];
  const notify = createNotifyTaxDocumentProblem(async (message) => { messages.push(message); return ok({ emailId: "e1" }); }, "founder@example.test");
  const it = world([rejectedOf(unconfirmed("d1"))]);
  await sendTaxSubmissionAlerts(new AbortController().signal, { ...it.deps(), notifyProblem: notify });
  expect(messages).toHaveLength(1);
  const [message] = messages;
  expect(message).toMatchObject({ to: "founder@example.test", subject: "Boleta B001-124 rechazada · Boutique Carla", idempotencyKey: "tax-submission-alert:d1:rejected" });
  for (const text of ["Boutique Carla", "#1042", "Boleta B001-124", "Rechazada", "La rechazó Factpro", "26/12/2026 18:04", "Mira el detalle con el comando", `pnpm tax-documents:report --company ${company}`]) {
    expect(message!.text).toContain(text);
    expect(message!.html).toContain(text);
  }
  for (const secret of ["no habido", "20601234567", "89.00", "S/", "Si no solicitaste este correo", "Si el botón"]) {
    expect(message!.text).not.toContain(secret);
    expect(message!.html).not.toContain(secret);
  }
});
