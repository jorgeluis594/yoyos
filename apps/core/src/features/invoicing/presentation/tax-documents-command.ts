import { createInstance } from "i18next";
import { z } from "zod";
import resources from "@core/app/locales";
import { salesMidnightUtc } from "@shared/orders-date";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { readerNameOf, type TraceReader } from "@core/src/shared/infrastructure/reader-token";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxDocumentProblemKind } from "@core/src/features/invoicing/domain/tax-document-problem";
import type { CheckedTaxDocument, CheckTaxDocumentError, CheckTaxDocumentErrorCode, CheckTaxDocumentInput } from "@core/src/features/invoicing/application/check-tax-document";
import type { ListTaxDocumentProblemsInput, TaxDocumentProblemEntry, TaxDocumentProblemList } from "@core/src/features/invoicing/application/list-tax-document-problems";
import { checkCommand, describeTaxDocumentProblem, problemTime, taxDocumentName, type ProblemTranslate } from "@core/src/features/invoicing/application/describe-tax-document-problem";

type Command = Readonly<{
  args: readonly string[];
  readers: readonly TraceReader[];
  osUser: string;
  /** Asked for only after the arguments are valid; the token never comes from argv or env. */
  token: () => Promise<string | null>;
  print: (text: string) => void;
  fail: (text: string) => void;
}>;

export type TaxDocumentsReportCommand = Command & Readonly<{
  report: (input: ListTaxDocumentProblemsInput) => Promise<Result<TaxDocumentProblemList, Readonly<{ code: string; message: string }>>>;
}>;

export type TaxDocumentCheckCommand = Command & Readonly<{
  check: (input: CheckTaxDocumentInput) => Promise<Result<CheckedTaxDocument, CheckTaxDocumentError>>;
}>;

/** The commands are read by the founder, in Spanish, like the alert email. */
async function translator(): Promise<ProblemTranslate> {
  const i18n = createInstance();
  await i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
  return i18n.getFixedT("es") as unknown as ProblemTranslate;
}

/** `--flag value` pairs, or null when the arguments are not pairs. */
function flags(args: readonly string[]): Record<string, string> | null {
  const values: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flag?.startsWith("--") || value === undefined) return null;
    values[flag.slice(2)] = value;
  }
  return values;
}

const problemFlags: Readonly<Record<string, TaxDocumentProblemKind>> = { unconfirmed: "unconfirmed", rejected: "rejected", "checks-stopped": "checks_stopped", "send-stopped": "send_stopped" };
const reportArguments = z.strictObject({ company: z.uuid().optional(), problem: z.enum(["unconfirmed", "rejected", "checks-stopped", "send-stopped"]).optional(), since: z.iso.date().optional() });
const checkArguments = z.strictObject({ company: z.uuid(), document: z.string().regex(/^[A-Z0-9]{1,8}-[1-9]\d{0,14}$/i) });

/** Stored texts come from outside: no line breaks or terminal escape codes reach the operator's screen. */
const printable = (text: string) => text.replace(/\p{Cc}+/gu, " ");

async function readerOf(command: Command, name: string, t: ProblemTranslate): Promise<string | null> {
  const token = await command.token();
  const reader = token === null ? null : readerNameOf(command.readers, token);
  if (reader === null) {
    log.warn({ event: "tax_documents_query_refused", command: name, osUser: command.osUser, reason: token === null ? "missing_token" : "unknown_token" }, "tax_documents_query_refused");
    command.fail(t(`taxDocumentProblems.commands.${token === null ? "tokenRequired" : "tokenUnknown"}`));
  }
  return reader;
}

function entryText(entry: TaxDocumentProblemEntry, t: ProblemTranslate): string {
  const label = (name: string) => t(`taxDocumentProblems.commands.labels.${name}`);
  const time = (date: Date | null) => date ? problemTime(date) : "—";
  const rows = [
    ...describeTaxDocumentProblem(entry, t),
    ...entry.providerText ? [{ label: label("detail"), value: entry.providerText }] : [],
    { label: label("lastCheck"), value: time(entry.lastCheckedAt) },
    { label: label("nextCheck"), value: time(entry.nextCheckAt) },
    { label: label("check"), value: checkCommand(entry.companyId, entry.series, entry.number) },
  ];
  return rows.map((row) => `${row.label}: ${printable(row.value)}`).join("\n");
}

/** Exit codes: 0 listed, 1 refused or failed (no document printed), 2 bad usage. */
export async function runTaxDocumentsReport(command: TaxDocumentsReportCommand): Promise<number> {
  const t = await translator();
  const values = flags(command.args);
  const parsed = values && reportArguments.safeParse(values);
  if (!parsed?.success) { command.fail(t("taxDocumentProblems.commands.reportUsage")); return 2; }
  const reader = await readerOf(command, "tax-documents:report", t);
  if (reader === null) return 1;
  const { company, problem, since } = parsed.data;
  const input: ListTaxDocumentProblemsInput = { companyId: (company ?? null) as CompanyId | null, problem: problem ? problemFlags[problem]! : null, rejectedSince: since ? new Date(salesMidnightUtc(since)) : null };
  const listed = await command.report(input);
  if (!listed.success) { command.fail(t("taxDocumentProblems.commands.listFailed")); return 1; }
  const { entries, unreadable } = listed.data;
  log.info({ event: "tax_documents_reported", reader, osUser: command.osUser, companyId: input.companyId, problem: input.problem, since: input.rejectedSince, documents: entries.length, unreadable }, "tax_documents_reported");
  const blocks = entries.map((entry) => entryText(entry, t));
  if (unreadable > 0) blocks.push(t("taxDocumentProblems.commands.unreadable", { count: unreadable }));
  if (blocks.length === 0) blocks.push(t(`taxDocumentProblems.commands.${company || problem || since ? "noneFiltered" : "none"}`));
  command.print(`${blocks.join("\n\n")}\n`);
  return 0;
}

/** What the document itself answers; the rest is a failure of the command. */
const answers: ReadonlySet<CheckTaxDocumentErrorCode> = new Set(["DOCUMENT_NOT_FOUND", "SEND_STOPPED", "NOT_CHECKABLE", "CHECK_IN_PROGRESS"]);

function checkedText(checked: CheckedTaxDocument, t: ProblemTranslate): string {
  const document = taxDocumentName(checked, t);
  switch (checked.outcome) {
    case "issued": return t("taxDocumentProblems.commands.issued", { document });
    case "rejected": return t("taxDocumentProblems.commands.rejected", { document, reason: t(`taxDocumentProblems.reasons.${checked.reason}`) });
    case "requeued": return t("taxDocumentProblems.commands.requeued", { kind: t(`taxDocumentProblems.kinds.${checked.kind}`).toLowerCase(), number: `${checked.series}-${checked.number}` });
    case "unchanged": return t("taxDocumentProblems.commands.unchanged");
    case "voided": return t("taxDocumentProblems.commands.voided", { document });
  }
}

/** Exit codes: 0 the document answered (also «nothing changed» or a refusal about it), 1 refused token or failed check, 2 bad usage. */
export async function runTaxDocumentCheck(command: TaxDocumentCheckCommand): Promise<number> {
  const t = await translator();
  const values = flags(command.args);
  const parsed = values && checkArguments.safeParse(values);
  if (!parsed?.success) { command.fail(t("taxDocumentProblems.commands.checkUsage")); return 2; }
  const reader = await readerOf(command, "tax-documents:check", t);
  if (reader === null) return 1;
  const [series, number] = parsed.data.document.toUpperCase().split("-") as [string, string];
  const companyId = parsed.data.company as CompanyId;
  const checked = await command.check({ companyId, series: series as Series, number: Number(number) as DocumentNumber });
  log.info({ event: "tax_document_checked", reader, osUser: command.osUser, companyId, saleDocumentId: checked.success ? checked.data.saleDocumentId : checked.error.saleDocumentId,
    outcome: checked.success ? checked.data.outcome : checked.error.code }, "tax_document_checked");
  if (checked.success) { command.print(`${checkedText(checked.data, t)}\n`); return 0; }
  const text = t(`taxDocumentProblems.commands.errors.${checked.error.code}`);
  if (answers.has(checked.error.code)) { command.print(`${text}\n`); return 0; }
  command.fail(text);
  return 1;
}
