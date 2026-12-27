import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, SaleDocumentId, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { listTaxDocumentProblems, type ListTaxDocumentProblemsDeps, type ListTaxDocumentProblemsInput, type StoredProblemSubmission } from "@core/src/features/invoicing/application/list-tax-document-problems";
import { money, provider, registered } from "@core/src/features/invoicing/application/sale-document-test-support";

const now = new Date("2026-12-27T15:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
const company = "company-1" as CompanyId;
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };

const base = (number: number, requestedAt: Date) => {
  const saleDocumentId = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}` as SaleDocumentId;
  return { saleDocumentId, companyId: company, amountsCheck: null, nextCheckAt: null, lastSentAt: requestedAt, overdueLoggedAt: null, failureReason: null,
    document: { id: saleDocumentId, orderId: `order-${number}` as OrderId, kind: "consumer" as const, series: "B001" as Series, number: number as DocumentNumber, requestedAt, totals, pdfSource: "own" as const } };
};
const stored = (submission: TaxSubmission, alertStartedAt: Date | null = null): StoredProblemSubmission => ({ submission, lastCheckedAt: null, alertStartedAt });
const rejected = (number: number, days: number) => stored({ ...base(number, ago(days)), status: "rejected", rejectedAt: ago(days), issuedAt: null, reason: "provider_rejected", providerMessage: "RUC no válido", provider: null });
const doubt = (number: number, days: number) => stored({ ...base(number, ago(days)), status: "unconfirmed", unconfirmedAt: ago(days), failureReason: "no_response" });
const stopped = (number: number, days: number, alertStartedAt: Date | null = null) =>
  stored({ ...base(number, ago(days)), status: "issued", issuedAt: ago(days), provider, taxAuthority: { ...registered, kind: "pending" }, xmlStoredAt: ago(days) }, alertStartedAt);
const givenUp = (number: number, days: number) => stored({ ...base(number, ago(days)), status: "queued" });

/** A fake with the filters the repository applies in SQL. */
function world(rows: readonly StoredProblemSubmission[], options: Readonly<{ unreadable?: number; failing?: boolean }> = {}) {
  const deps: ListTaxDocumentProblemsDeps = {
    listCompaniesWithProblems: async () => ok([company]),
    findProblemSubmissions: async (_companyId, filters) => {
      if (options.failing) return err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" });
      const statuses = { unconfirmed: "unconfirmed", rejected: "rejected", checks_stopped: "issued", send_stopped: "queued" } as const;
      return ok({ unreadable: options.unreadable ?? 0, submissions: rows.filter(({ submission }) => (!filters.problem || submission.status === statuses[filters.problem])
        && (submission.status !== "rejected" || submission.rejectedAt >= filters.rejectedSince)) });
    },
    findCompanyName: async () => ok("Boutique Carla"),
    findOrderNumbers: async (_companyId, ids) => ok(new Map(ids.map((id) => [id, 1042]))),
    rejectedListedDays: 30,
    clock: () => now,
  };
  return deps;
}
const all: ListTaxDocumentProblemsInput = { companyId: null, problem: null, rejectedSince: null };
const numbers = async (deps: ListTaxDocumentProblemsDeps, input: Partial<ListTaxDocumentProblemsInput> = {}) => {
  const listed = await listTaxDocumentProblems({ ...all, ...input }, deps);
  if (!listed.success) throw new Error(listed.error.code);
  return listed.data.entries.map((entry) => entry.number);
};

test("a rejection older than 30 days is listed only with an earlier since", async () => {
  const deps = world([rejected(1, 10), rejected(2, 40)]);
  expect(await numbers(deps)).toEqual([1]);
  expect(await numbers(deps, { rejectedSince: ago(45) })).toEqual([1, 2]);
});

test("doubts and stopped documents are listed whatever their age", async () => {
  expect(await numbers(world([doubt(1, 100), stopped(2, 200), givenUp(3, 300)]))).toEqual([1, 2, 3]);
});

test("the problem filter lists only that problem", async () => {
  const deps = world([rejected(1, 1), doubt(2, 2), stopped(3, 5), givenUp(4, 3)]);
  expect(await numbers(deps, { problem: "rejected" })).toEqual([1]);
  expect(await numbers(deps, { problem: "checks_stopped" })).toEqual([3]);
});

test("a stopped problem without an alert row shows the estimated start and keeps its place in the list", async () => {
  const listed = await listTaxDocumentProblems(all, world([rejected(1, 1), stopped(2, 5), stopped(3, 20, ago(0.5)), givenUp(4, 1.5)]));
  if (!listed.success) throw new Error("list failed");
  // Three days after the issue for stopped checks, the request for a stopped send, and the alert's moment when there is one.
  expect(listed.data.entries.map((entry) => [entry.number, entry.startedAt])).toEqual([[3, ago(0.5)], [1, ago(1)], [4, ago(1.5)], [2, ago(2)]]);
});

test("an entry carries the stored provider text, the company and the order", async () => {
  const listed = await listTaxDocumentProblems(all, world([rejected(1, 1)]));
  expect(listed).toMatchObject({ success: true, data: { unreadable: 0, entries: [{ companyName: "Boutique Carla", orderNumber: 1042, providerText: "RUC no válido", cause: { kind: "rejected", reason: "provider_rejected" } }] } });
});

test("a list that cannot be read is an error, never an empty list", async () => {
  expect(await listTaxDocumentProblems(all, world([], { failing: true }))).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
