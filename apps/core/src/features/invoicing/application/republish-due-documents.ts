import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";

type Failure = Readonly<{ code: string; message: string }>;

export type RepublishDueDocumentsDependencies = Readonly<{
  /** Company ids only, read outside any company. */
  listCompaniesWithDueDocuments: (now: Date) => Promise<Result<readonly CompanyId[], Failure>>;
  withTenant: <T>(companyId: CompanyId, work: () => Promise<T>) => Promise<T>;
  listDueDocumentOrderIds: (now: Date, limit: number) => Promise<Result<readonly OrderId[], Failure>>;
  publishDocumentDue: (payload: Readonly<{ companyId: CompanyId; orderId: OrderId }>) => Promise<Result<unknown, Failure>>;
  perCompany: number;
  clock: () => Date;
  log: InvoicingLog;
}>;

/** The minute job: a lost event, a dead process and a retry all reach the issue here. A company that answers with a failure does not stop the others; an exception ends the run. */
export async function republishDueDocuments(signal: AbortSignal, deps: RepublishDueDocumentsDependencies): Promise<Result<null, Failure>> {
  const started = deps.clock().getTime();
  const listed = await deps.listCompaniesWithDueDocuments(deps.clock());
  if (!listed.success) return listed;
  let published = 0;
  let failedCompanies = 0;
  for (const companyId of listed.data) {
    if (signal.aborted) break;
    const served = await deps.withTenant(companyId, async (): Promise<boolean> => {
      const due = await deps.listDueDocumentOrderIds(deps.clock(), deps.perCompany);
      if (!due.success) return false;
      let complete = true;
      for (const orderId of due.data) {
        const sent = await deps.publishDocumentDue({ companyId, orderId });
        if (sent.success) published += 1; else complete = false;
      }
      return complete;
    });
    if (!served) failedCompanies += 1;
  }
  if (listed.data.length > 0) deps.log.info({ event: "due_documents_run", companies: listed.data.length, published, failedCompanies,
    durationMs: deps.clock().getTime() - started }, "due_documents_run");
  return failedCompanies > 0 ? err({ code: "PERSISTENCE_UNAVAILABLE", message: "Some due documents could not be published" }) : ok(null);
}
