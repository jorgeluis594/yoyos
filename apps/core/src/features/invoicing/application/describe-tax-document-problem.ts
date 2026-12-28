import { salesTimeZone } from "@shared/orders-date";
import type { TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxDocumentProblemCause } from "@core/src/features/invoicing/domain/tax-document-problem";

/** The translator of the app's texts, narrowed to what these rows need. */
export type ProblemTranslate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

export type DescribedTaxDocumentProblem = Readonly<{
  companyName: string; orderNumber: number | null; kind: TaxDocumentKind; series: string; number: number; cause: TaxDocumentProblemCause; startedAt: Date;
}>;

export type ProblemRow = Readonly<{ label: string; value: string }>;

/** The command that lists a company's documents with problems, run from `apps/core`. */
export const reportCommand = (companyId: string): string => `pnpm tax-documents:report --company ${companyId}`;

/** The command that checks one of them again. */
export const checkCommand = (companyId: string, series: string, number: number): string => `pnpm tax-documents:check --company ${companyId} --document ${series}-${number}`;

/** The translated kind followed by the series and number: «<kind> B001-124». */
export const taxDocumentName = (document: Pick<DescribedTaxDocumentProblem, "kind" | "series" | "number">, t: ProblemTranslate): string =>
  `${t(`taxDocumentProblems.kinds.${document.kind}`)} ${document.series}-${document.number}`;

/** «26/12/2026 18:04», in the sales time zone. */
export function problemTime(date: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: salesTimeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/** The labelled rows the alert email and the list share. They carry no buyer data, amounts or provider text. */
export function describeTaxDocumentProblem(problem: DescribedTaxDocumentProblem, t: ProblemTranslate): readonly ProblemRow[] {
  const row = (label: string, value: string): ProblemRow => ({ label: t(`taxDocumentProblems.labels.${label}`), value });
  return [
    row("company", problem.companyName),
    row("order", problem.orderNumber === null ? "—" : `#${problem.orderNumber}`),
    row("document", taxDocumentName(problem, t)),
    row("problem", t(`taxDocumentProblems.problems.${problem.cause.kind}`)),
    row("reason", t(`taxDocumentProblems.reasons.${problem.cause.reason}`)),
    row("since", problemTime(problem.startedAt)),
    row("action", t(`taxDocumentProblems.actions.${problem.cause.kind}`)),
  ];
}
