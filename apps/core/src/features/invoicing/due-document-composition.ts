import { ok, err } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { EventHandler, ScheduledJobHandler } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import type { OrderForSaleDocument, TaxSubmissionLock } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { CompanyId } from "@shared/identity";
import { issueDueDocument, type IssueDueDocumentDeps } from "@core/src/features/invoicing/application/issue-due-document";
import { republishDueDocuments, type RepublishDueDocumentsDependencies } from "@core/src/features/invoicing/application/republish-due-documents";
import { findCompanyFiscalProfile, invoicingCountryOf } from "@core/src/features/invoicing/composition";
import { insertDocumentShare } from "@core/src/features/invoicing/infrastructure/document-share-repository";
import { takeNextNumber } from "@core/src/features/invoicing/infrastructure/document-series-repository";
import { findCompanyCountry } from "@core/src/features/invoicing/infrastructure/fiscal-profile-repository";
import { invoicingEnabled, invoicingEnv } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { saleDocumentRepository } from "@core/src/features/invoicing/infrastructure/sale-document-repository";
import { issueTransactionOf } from "@core/src/features/invoicing/issue-transaction";
import { clock, limits, provider, sha256Hex } from "@core/src/features/invoicing/tax-submission-composition";

// The worker side of automatic issue. Like `tax-submission-composition.ts` it imports neither the event bus nor the orders wiring: the caller
// injects the orders capabilities and the publisher, so the event handlers can register it without a dependency cycle.

type Failure = Readonly<{ code: string; message: string }>;

/** What automatic issue needs from the orders. The orders wiring supplies them. */
export type DueDocumentOrders = Readonly<{
  findOrderForSaleDocument: (orderId: OrderId) => ReturnType<IssueDueDocumentDeps["findOrderForSaleDocument"]>;
  setTaxSubmissionLock: (orderId: OrderId, lock: TaxSubmissionLock | null) => ReturnType<IssueDueDocumentDeps["setTaxSubmissionLock"]>;
  automaticIssue: Readonly<{ findSince: IssueDueDocumentDeps["findAutomaticIssueSince"]; lockSetting: IssueDueDocumentDeps["lockAutomaticIssueSetting"] }>;
  documentRequests: Pick<IssueDueDocumentDeps, "findOrderForAutomaticIssue" | "lockDocumentRequest" | "settleDocumentRequest" | "deferDocumentRequest">
    & Pick<RepublishDueDocumentsDependencies, "listCompaniesWithDueDocuments" | "listDueDocumentOrderIds">;
}>;

export type PublishInvoicingEvent = <Name extends "tax_submission_queued" | "team_notice_due">(name: Name, payload: AppEvents[Name]) => Promise<Result<unknown, Failure>>;
/** What the composition of the app gives besides the orders: this feature imports neither the event bus nor the store of the team notices. */
export type DueDocumentPorts = Readonly<{ publish: PublishInvoicingEvent; recordTeamNotice: IssueDueDocumentDeps["recordTeamNotice"] }>;

const createDeps = (orders: DueDocumentOrders, { publish, recordTeamNotice }: DueDocumentPorts): IssueDueDocumentDeps => ({
  available: invoicingEnabled && invoicingEnv.tokenKey !== null && provider !== null,
  countryOf: invoicingCountryOf, findCompanyCountry, findFiscalProfile: findCompanyFiscalProfile, transaction: issueTransactionOf,
  findOrderForSaleDocument: orders.findOrderForSaleDocument, setTaxSubmissionLock: orders.setTaxSubmissionLock,
  findOrderForAutomaticIssue: orders.documentRequests.findOrderForAutomaticIssue, lockDocumentRequest: orders.documentRequests.lockDocumentRequest,
  settleDocumentRequest: orders.documentRequests.settleDocumentRequest, deferDocumentRequest: orders.documentRequests.deferDocumentRequest,
  findAutomaticIssueSince: orders.automaticIssue.findSince, lockAutomaticIssueSetting: orders.automaticIssue.lockSetting,
  findTaxSubmission: saleDocumentRepository.findTaxSubmission, findOrderTaxDocumentId: saleDocumentRepository.findOrderTaxDocumentId, takeNextNumber,
  insertQueuedTaxSubmission: saleDocumentRepository.insertQueuedTaxSubmission, insertShare: insertDocumentShare, recordTeamNotice,
  publishTaxSubmissionQueued: (payload) => publish("tax_submission_queued", payload), publishTeamNoticeDue: ({ companyId, noticeId }) => publish("team_notice_due", { companyId: companyId as CompanyId, noticeId }),
  limits: { retrySeconds: limits.automaticRetrySeconds, giveUpSeconds: limits.automaticGiveUpSeconds }, sha256Hex, log, clock,
});

/** Handler of `order_document_due`. It never fails the job: the request row says what is left to do. `overrides` lets tests set a failure or a clock. */
export const createIssueDueDocumentHandler = (orders: DueDocumentOrders, ports: DueDocumentPorts, overrides: Partial<IssueDueDocumentDeps> = {}):
EventHandler<AppEvents, "order_document_due"> => {
  const deps = { ...createDeps(orders, ports), ...overrides };
  return async ({ companyId, orderId }) => {
    await withTenantIsolation(companyId, () => issueDueDocument({ companyId, orderId }, deps));
    return ok(undefined);
  };
};

/** The job `recover-due-documents`. Registered also with invoicing off, so that a request ends with its reason. */
export const createRecoverDueDocumentsJob = (orders: DueDocumentOrders,
  publishDocumentDue: RepublishDueDocumentsDependencies["publishDocumentDue"]): ScheduledJobHandler => async ({ signal }) => {
  const result = await republishDueDocuments(signal, {
    listCompaniesWithDueDocuments: orders.documentRequests.listCompaniesWithDueDocuments, listDueDocumentOrderIds: orders.documentRequests.listDueDocumentOrderIds,
    withTenant: async (companyId, work) => await withTenantIsolation(companyId, work), publishDocumentDue, perCompany: limits.dueDocumentsPerCompany, log, clock,
  });
  return result.success ? ok(undefined) : err({ ...result.error, retryable: true });
};
