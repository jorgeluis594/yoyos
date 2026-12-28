import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, SaleDocumentId, Series, TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";
import { defaultCadence, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { problemOf, type TaxDocumentProblem, type TaxDocumentProblemCause, type TaxDocumentProblemKind } from "@core/src/features/invoicing/domain/tax-document-problem";
import type { DescribedTaxDocumentProblem } from "@core/src/features/invoicing/application/describe-tax-document-problem";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

export type ListTaxDocumentProblemsInput = Readonly<{ companyId: CompanyId | null; problem: TaxDocumentProblemKind | null; rejectedSince: Date | null }>;

export type StoredProblemSubmission = Readonly<{ submission: TaxSubmission; lastCheckedAt: Date | null; alertStartedAt: Date | null }>;

export type TaxDocumentProblemEntry = DescribedTaxDocumentProblem & Readonly<{
  companyId: CompanyId; saleDocumentId: SaleDocumentId; kind: TaxDocumentKind; series: Series; number: DocumentNumber;
  /** What the provider or the tax authority said, when it is stored. */
  providerText: string | null;
  lastCheckedAt: Date | null; nextCheckAt: Date | null;
}>;

export type TaxDocumentProblemList = Readonly<{ entries: readonly TaxDocumentProblemEntry[]; unreadable: number }>;

export type ListTaxDocumentProblemsDeps = Readonly<{
  listCompaniesWithProblems: (now: Date) => Promise<Result<readonly CompanyId[], PersistenceUnavailable>>;
  /** `rejectedSince` only limits the rejected documents. Each unreadable row is already logged by the repository. */
  findProblemSubmissions: (companyId: CompanyId, filters: Readonly<{ problem: TaxDocumentProblemKind | null; rejectedSince: Date }>, now: Date) =>
    Promise<Result<Readonly<{ submissions: readonly StoredProblemSubmission[]; unreadable: number }>, PersistenceUnavailable>>;
  findCompanyName: (companyId: CompanyId) => Promise<Result<string | null, PersistenceUnavailable>>;
  findOrderNumbers: (companyId: CompanyId, ids: readonly OrderId[]) => Promise<Result<ReadonlyMap<OrderId, number>, PersistenceUnavailable>>;
  /** For how many days a rejected document is listed when no date is given. */
  rejectedListedDays: number;
  clock: () => Date;
}>;

const dayMs = 24 * 60 * 60 * 1000;

/**
 * When the problem started: what the state stores, else what its alert recorded, else the estimate for a stopped problem whose alert row is not
 * written yet: an issued document stops three days after it was issued, and a send that gave up started when the document was requested.
 */
function startedAtOf(problem: TaxDocumentProblem, { submission, alertStartedAt }: StoredProblemSubmission): Date {
  const stored = problem.startedAt ?? alertStartedAt;
  if (stored) return stored;
  return submission.status === "issued" ? new Date(submission.issuedAt.getTime() + defaultCadence.taxAuthorityUntilMs) : submission.document.requestedAt;
}

function providerTextOf(submission: TaxSubmission): string | null {
  if (submission.status === "rejected") return submission.providerMessage || null;
  return submission.status === "issued" ? submission.taxAuthority.description || null : null;
}

/**
 * Every document that has a problem now, across companies or of one, the latest problem first. A company that cannot be read fails the whole list:
 * it is never partial, and a row that cannot be read is counted so the list never claims there is nothing.
 */
export async function listTaxDocumentProblems(input: ListTaxDocumentProblemsInput, deps: ListTaxDocumentProblemsDeps): Promise<Result<TaxDocumentProblemList, PersistenceUnavailable>> {
  const now = deps.clock();
  const rejectedSince = input.rejectedSince ?? new Date(now.getTime() - deps.rejectedListedDays * dayMs);
  let companies: readonly CompanyId[] = input.companyId ? [input.companyId] : [];
  if (!input.companyId) {
    const listed = await deps.listCompaniesWithProblems(now);
    if (!listed.success) return err(listed.error);
    companies = listed.data;
  }
  const entries: TaxDocumentProblemEntry[] = [];
  let unreadable = 0;
  for (const companyId of companies) {
    const found = await deps.findProblemSubmissions(companyId, { problem: input.problem, rejectedSince }, now);
    if (!found.success) return err(found.error);
    unreadable += found.data.unreadable;
    const problems = found.data.submissions.flatMap((stored) => {
      const problem = problemOf(stored.submission);
      return problem ? [{ stored, problem }] : [];
    });
    if (problems.length === 0) continue;
    const name = await deps.findCompanyName(companyId);
    if (!name.success) return err(name.error);
    const numbers = await deps.findOrderNumbers(companyId, problems.map(({ stored }) => stored.submission.document.orderId));
    if (!numbers.success) return err(numbers.error);
    for (const { stored, problem } of problems) {
      const { submission } = stored;
      const { document } = submission;
      entries.push({ companyId, companyName: name.data ?? companyId, orderNumber: numbers.data.get(document.orderId) ?? null, saleDocumentId: submission.saleDocumentId,
        kind: document.kind, series: document.series, number: document.number, cause: { kind: problem.kind, reason: problem.reason } as TaxDocumentProblemCause,
        startedAt: startedAtOf(problem, stored), providerText: providerTextOf(submission), lastCheckedAt: stored.lastCheckedAt, nextCheckAt: submission.nextCheckAt });
    }
  }
  entries.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || a.saleDocumentId.localeCompare(b.saleDocumentId));
  return ok({ entries, unreadable });
}
