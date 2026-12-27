import { infiniteQueryOptions, type QueryClient } from "@tanstack/react-query";
import { localizedPath } from "@core/app/locale";
import { refusalOf, type AccessRefusal } from "@core/app/lib/access-refusal";
import { jsonBody, RequestError, requestJson } from "@core/app/lib/request";
import { saleDocumentPreviewQuery, salesNotePreviewQuery, type issueSaleDocumentMutation, type issueSalesNoteMutation } from "@core/src/features/invoicing/client-composition";
import type { VoucherApi } from "@core/src/features/in-store-sales/presentation/issue-voucher";
import { catalogResponseSchema, codeResponseSchema, saleResponseSchema, stockResponseSchema, type ChargeRequest } from "@shared/contracts/in-store-sales";
import { chargeErrorSchema } from "@core/src/features/in-store-sales/presentation/schemas";
import type { ChargeRefusal, SaleVoucher } from "@shared/in-store-sale";

/** Initial values, adjustable: how a charge without an answer is looked for. */
export const verifyEveryMs = 2_000;
export const verifyForMs = 10_000;

/** Under the page's own locale: without the prefix the access guard redirects and the browser repeats a POST as a GET. */
const localized = (target: string) => localizedPath(window.location.pathname, target);
type Signal = Readonly<{ signal: AbortSignal }>;

export const chargeMutation = { mutationFn: (input: ChargeRequest) => requestJson(localized("/in-store-sale/charge"), saleResponseSchema, jsonBody("POST", input)) };

export type ChargeFailure = Readonly<{ kind: "refused"; error: ChargeRefusal }>
  /** `not_sent`: nothing left the browser. `in_doubt`: it may have been recorded, so it has to be read. */
  | Readonly<{ kind: "not_sent" }> | Readonly<{ kind: "in_doubt" }>
  /** The session, the role or the feature refused it before anything was recorded. */
  | Readonly<{ kind: "refused_access"; reason: AccessRefusal }>;

export function chargeFailure(error: unknown): ChargeFailure {
  const reason = refusalOf(error);
  if (reason) return { kind: "refused_access", reason };
  if (!(error instanceof RequestError)) return { kind: "in_doubt" };
  if (error.status === 0) return { kind: "not_sent" };
  const refused = chargeErrorSchema.safeParse(error.body);
  // A server failure may have come after the commit.
  return refused.success && error.status < 500 ? { kind: "refused", error: refused.data.error } : { kind: "in_doubt" };
}

/** Reads the sale at once and every 2 s until 10 s have passed since the charge was sent. A refused read stays refused. */
export const saleVerificationQuery = (orderId: string, sentAt: number) => ({
  queryKey: ["in-store-sale", "sale", orderId],
  queryFn: ({ signal }: Signal) => requestJson(localized(`/in-store-sale/sales/${encodeURIComponent(orderId)}`), saleResponseSchema, { signal }),
  retry: (_failures: number, error: Error) => !refusalOf(error) && Date.now() - sentAt < verifyForMs,
  retryDelay: verifyEveryMs,
});

/** The variants route for the warehouse of the branch of the sale; `null` while the business has no branches. */
const variantsPath = (query: Readonly<Record<string, string>>, branchId: string | null) =>
  localized(`/in-store-sale/variants?${new URLSearchParams({ ...query, ...branchId ? { branch: branchId } : {} })}`);
const catalogKey = ["in-store-sale", "catalog"] as const;
/** The units on the cards after a sale or a refusal: they are read again. */
export const staleCatalog = { queryKey: catalogKey };
/** The catalog in parts: each one says where the next starts. */
export const catalogQuery = ({ text, categoryId, branchId }: Readonly<{ text: string; categoryId: string | null; branchId: string | null }>) => infiniteQueryOptions({
  queryKey: [...catalogKey, branchId, categoryId, text],
  queryFn: ({ signal, pageParam }) => requestJson(variantsPath({ text, ...categoryId ? { category: categoryId } : {}, ...pageParam ? { after: pageParam } : {} }, branchId),
    catalogResponseSchema, { signal }),
  initialPageParam: null as string | null,
  getNextPageParam: (last) => last.next,
});
export const codeQuery = (code: string, branchId: string | null = null) => ({
  queryKey: ["in-store-sale", "code", branchId, code],
  queryFn: ({ signal }: Signal) => requestJson(variantsPath({ code }, branchId), codeResponseSchema, { signal }),
});
/** The units the lines of the sale have in another branch. */
export const lineStockQuery = (variantIds: readonly string[], branchId: string) => ({
  queryKey: ["in-store-sale", "line-stock", branchId, ...variantIds], staleTime: 0,
  queryFn: ({ signal }: Signal) => requestJson(variantsPath({ ids: variantIds.join(",") }, branchId), stockResponseSchema, { signal }),
});

/** The sale documents' requests as the screen runs them. */
export type VoucherRequests = Readonly<{
  queryClient: QueryClient;
  issueDocument: (input: Parameters<typeof issueSaleDocumentMutation.mutationFn>[0]) => Promise<unknown>;
  issueNote: (input: Parameters<typeof issueSalesNoteMutation.mutationFn>[0]) => Promise<unknown>;
}>;

/** The order's own sale document routes, the ones the order view uses, with the id created before charging. */
export function voucherApi({ queryClient, issueDocument, issueNote }: VoucherRequests, orderId: string, documentId: string, voucher: Exclude<SaleVoucher, { kind: "none" }>, customerName: string): VoucherApi {
  const order = localized(`/orders/${encodeURIComponent(orderId)}`);
  if (voucher.kind === "sales_note") {
    const path = `${order}/sales-note`;
    return { preview: () => queryClient.fetchQuery(salesNotePreviewQuery(path)), issue: (expectedDigest) => issueNote({ path, documentId, customerName, expectedDigest }) };
  }
  const path = `${order}/sale-documents`;
  return { preview: () => queryClient.fetchQuery(saleDocumentPreviewQuery(path, voucher.kind)),
    issue: (expectedDigest) => issueDocument({ path, saleDocumentId: documentId, kind: voucher.kind, buyer: voucher.buyer, expectedDigest }) };
}
