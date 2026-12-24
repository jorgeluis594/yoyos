import type { QueryClient } from "@tanstack/react-query";
import { localizedPath } from "@core/app/locale";
import { accessRefusalOf, privateFetch, type AccessRefusal } from "@core/app/lib/private-fetch";
import { saleDocumentPreviewQuery, salesNotePreviewQuery, type issueSaleDocumentMutation, type issueSalesNoteMutation } from "@core/src/features/invoicing/client-composition";
import type { VoucherApi } from "@core/src/features/in-store-sales/presentation/issue-voucher";
import {
  chargeErrorSchema, codeResponseSchema, saleResponseSchema, searchResponseSchema,
  type ChargedSaleJson, type ChargeErrorJson, type ChargeRequest, type CodeMatchJson, type SearchJson, type VoucherRequest,
} from "@core/src/features/in-store-sales/presentation/schemas";

/** Initial values, adjustable: how long each request waits, and how a charge without an answer is looked for. */
const requestTimeoutMs = 15_000;
export const verifyEveryMs = 2_000;
export const verifyForMs = 10_000;

/** Under the page's own locale: without the prefix the access guard redirects and the browser repeats a POST as a GET. */
const localized = (target: string) => localizedPath(window.location.pathname, target);

const read = (url: string, signal?: AbortSignal) => {
  const timeout = AbortSignal.timeout(requestTimeoutMs);
  return privateFetch(localized(url), { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
};

export type ChargeOutcome =
  | Readonly<{ kind: "charged"; sale: ChargedSaleJson }>
  | Readonly<{ kind: "refused"; error: ChargeErrorJson }>
  /** NOT_SENT: nothing left the browser. IN_DOUBT: it may have been recorded, so it has to be read. */
  | Readonly<{ kind: "not_sent" }>
  | Readonly<{ kind: "in_doubt" }>
  /** The session, the role or the feature refused it before anything was recorded. */
  | Readonly<{ kind: "refused_access"; reason: AccessRefusal }>;

export async function chargeRequest(input: ChargeRequest): Promise<ChargeOutcome> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { kind: "not_sent" };
  try {
    const response = await privateFetch(localized("/in-store-sale/charge"), { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(requestTimeoutMs) });
    const reason = await accessRefusalOf(response);
    if (reason) return { kind: "refused_access", reason };
    const body: unknown = await response.json();
    if (response.ok) {
      const parsed = saleResponseSchema.safeParse(body);
      return parsed.success ? { kind: "charged", sale: parsed.data.sale } : { kind: "in_doubt" };
    }
    const refused = chargeErrorSchema.safeParse(body);
    // A server failure may have come after the commit.
    return refused.success && response.status < 500 ? { kind: "refused", error: refused.data.error } : { kind: "in_doubt" };
  } catch {
    return { kind: "in_doubt" };
  }
}

export async function readSaleRequest(orderId: string): Promise<ChargedSaleJson | "missing" | "unknown" | AccessRefusal> {
  try {
    const response = await read(`/in-store-sale/sales/${encodeURIComponent(orderId)}`);
    const reason = await accessRefusalOf(response);
    if (reason) return reason;
    if (response.status === 404) return "missing";
    if (!response.ok) return "unknown";
    const parsed = saleResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.sale : "unknown";
  } catch { return "unknown"; }
}

export type Verification = Readonly<{ kind: "recorded"; sale: ChargedSaleJson }> | Readonly<{ kind: "not_recorded" }>
  | Readonly<{ kind: "unverified"; reason?: AccessRefusal }>;

/** Reads the sale at once and every 2 s until 10 s have passed since the charge was sent; only then is it «not recorded». */
export async function verifySale(orderId: string, sentAt: number): Promise<Verification> {
  for (;;) {
    const found = await readSaleRequest(orderId);
    if (typeof found !== "string") return { kind: "recorded", sale: found };
    // A refused read stays refused: waiting does not change it.
    if (found !== "missing" && found !== "unknown") return { kind: "unverified", reason: found };
    if (Date.now() - sentAt >= verifyForMs) return { kind: found === "missing" ? "not_recorded" : "unverified" };
    await new Promise((resolve) => setTimeout(resolve, verifyEveryMs));
  }
}

/** `null` when the search could not be read. */
export async function searchVariantsRequest(text: string, signal: AbortSignal): Promise<SearchJson | null> {
  try {
    const response = await read(`/in-store-sale/variants?${new URLSearchParams({ text })}`, signal);
    if (!response.ok) return null;
    const parsed = searchResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}

export type CodeLookup = Readonly<{ kind: "found"; match: CodeMatchJson }> | Readonly<{ kind: "failed"; reason?: AccessRefusal }>;

export async function findCodeRequest(code: string): Promise<CodeLookup> {
  try {
    const response = await read(`/in-store-sale/variants?${new URLSearchParams({ code })}`);
    const reason = await accessRefusalOf(response);
    if (reason) return { kind: "failed", reason };
    if (!response.ok) return { kind: "failed" };
    const parsed = codeResponseSchema.safeParse(await response.json());
    return parsed.success ? { kind: "found", match: parsed.data.match } : { kind: "failed" };
  } catch { return { kind: "failed" }; }
}

/** The sale documents' requests as the screen runs them. */
export type VoucherRequests = Readonly<{
  queryClient: QueryClient;
  issueDocument: (input: Parameters<typeof issueSaleDocumentMutation.mutationFn>[0]) => Promise<unknown>;
  issueNote: (input: Parameters<typeof issueSalesNoteMutation.mutationFn>[0]) => Promise<unknown>;
}>;

/** The order's own sale document routes, the ones the order view uses, with the id created before charging. */
export function voucherApi({ queryClient, issueDocument, issueNote }: VoucherRequests, orderId: string, documentId: string, voucher: Exclude<VoucherRequest, { kind: "none" }>, customerName: string): VoucherApi {
  const order = localized(`/orders/${encodeURIComponent(orderId)}`);
  if (voucher.kind === "sales_note") {
    const path = `${order}/sales-note`;
    return { preview: () => queryClient.fetchQuery(salesNotePreviewQuery(path)), issue: (expectedDigest) => issueNote({ path, documentId, customerName, expectedDigest }) };
  }
  const path = `${order}/sale-documents`;
  return { preview: () => queryClient.fetchQuery(saleDocumentPreviewQuery(path, voucher.kind)),
    issue: (expectedDigest) => issueDocument({ path, saleDocumentId: documentId, kind: voucher.kind, buyer: voucher.buyer, expectedDigest }) };
}
