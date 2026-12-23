import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { saleDocumentCardSchema, type SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { saleDocumentPreviewSchema, salesNoteIssuedSchema, salesNotePreviewSchema, type IssueRequest, type SaleDocumentPreviewJson, type SalesNoteIssueRequest, type SalesNotePreviewJson, type SalesNoteRowJson } from "@core/src/features/invoicing/presentation/schemas";
import { privateFetch } from "@core/app/lib/private-fetch";

/** `no_answer`: the request may or may not have reached core. Any other code is core's refusal, with the preview an `ORDER_CHANGED` carries and the buyer issues of an `INVALID_BUYER`. */
export type SaleDocumentApiError = Readonly<{ code: string; message: string; preview?: SaleDocumentPreviewJson; salesNotePreview?: SalesNotePreviewJson; issues?: readonly Readonly<{ field: string; rule: string }>[] }>;
export type SaleDocumentFile = "pdf" | "xml";

/** The seller's calls to the order's tax document routes. The card and the dialog take it as a prop so their tests run on fakes. */
export type SaleDocumentApi = Readonly<{
  read: () => Promise<Result<SaleDocumentCardJson, SaleDocumentApiError>>;
  preview: (kind: "consumer" | "business") => Promise<Result<SaleDocumentPreviewJson, SaleDocumentApiError>>;
  issue: (request: Omit<IssueRequest, "intent">) => Promise<Result<SaleDocumentCardJson, SaleDocumentApiError>>;
  check: (saleDocumentId: string) => Promise<Result<SaleDocumentCardJson, SaleDocumentApiError>>;
  /** Fetches the file and hands it to the browser; fails without side effects. */
  download: (saleDocumentId: string, file: SaleDocumentFile, filename: string) => Promise<Result<null, SaleDocumentApiError>>;
}>;

const timeoutMs = 40000;
const noAnswer = (): SaleDocumentApiError => ({ code: "no_answer", message: "No answer" });

async function send(url: string, init: RequestInit): Promise<Response | null> {
  try { return await privateFetch(url, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(timeoutMs), ...init }); } catch { return null; }
}
async function json(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return undefined; }
}

async function refusal(response: Response): Promise<SaleDocumentApiError> {
  const body = await json(response);
  const error = typeof body === "object" && body !== null && "error" in body && typeof body.error === "object" && body.error !== null ? body.error as Record<string, unknown> : null;
  if (!error || typeof error.code !== "string") return { code: response.status >= 500 ? "UNAVAILABLE" : "UNREADABLE", message: "Unreadable answer" };
  const preview = saleDocumentPreviewSchema.safeParse(error.preview);
  const salesNotePreview = salesNotePreviewSchema.safeParse(error.preview);
  const issues = Array.isArray(error.issues) ? error.issues.filter((issue): issue is { field: string; rule: string } => typeof issue?.field === "string" && typeof issue?.rule === "string") : undefined;
  return { code: error.code, message: typeof error.message === "string" ? error.message : error.code, ...(preview.success ? { preview: preview.data } : {}), ...(salesNotePreview.success ? { salesNotePreview: salesNotePreview.data } : {}), ...(issues ? { issues } : {}) };
}

async function readCard(response: Response | null): Promise<Result<SaleDocumentCardJson, SaleDocumentApiError>> {
  if (!response) return err(noAnswer());
  if (!response.ok) return err(await refusal(response));
  const parsed = saleDocumentCardSchema.safeParse(await json(response));
  return parsed.success ? ok(parsed.data) : err(noAnswer());
}

const post = (url: string, body: unknown) => send(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** `saleDocumentsPath` is the order's sale documents route (`…/orders/:orderId/sale-documents`); the check and the files hang from it. */
export function webSaleDocumentApi(saleDocumentsPath: string): SaleDocumentApi {
  return {
    read: async () => readCard(await send(saleDocumentsPath, {})),
    preview: async (kind) => {
      const response = await post(saleDocumentsPath, { intent: "preview", kind });
      if (!response) return err(noAnswer());
      if (!response.ok) return err(await refusal(response));
      const parsed = saleDocumentPreviewSchema.safeParse(await json(response));
      return parsed.success ? ok(parsed.data) : err(noAnswer());
    },
    issue: async (request) => readCard(await post(saleDocumentsPath, { intent: "issue", ...request })),
    check: async (saleDocumentId) => readCard(await post(`${saleDocumentsPath}/check`, { saleDocumentId })),
    download: async (saleDocumentId, file, filename) => {
      const response = await send(`${saleDocumentsPath}/${encodeURIComponent(saleDocumentId)}/${file}`, {});
      if (!response) return err(noAnswer());
      if (!response.ok) return err(await refusal(response));
      const url = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement("a"), { href: url, download: filename });
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return ok(null);
    },
  };
}

/** The seller's calls to the order's nota de venta route. The PDF is downloaded through `SaleDocumentApi.download`, like any document's. */
export type SalesNoteApi = Readonly<{
  preview: () => Promise<Result<SalesNotePreviewJson, SaleDocumentApiError>>;
  issue: (request: SalesNoteIssueRequest) => Promise<Result<SalesNoteRowJson, SaleDocumentApiError>>;
}>;

/** `salesNotePath` is the order's nota de venta route (`…/orders/:orderId/sales-note`). */
export function webSalesNoteApi(salesNotePath: string): SalesNoteApi {
  return {
    preview: async () => {
      const response = await post(salesNotePath, { intent: "preview" });
      if (!response) return err(noAnswer());
      if (!response.ok) return err(await refusal(response));
      const parsed = salesNotePreviewSchema.safeParse(await json(response));
      return parsed.success ? ok(parsed.data) : err(noAnswer());
    },
    issue: async (request) => {
      const response = await post(salesNotePath, { intent: "issue", ...request });
      if (!response) return err(noAnswer());
      if (!response.ok) return err(await refusal(response));
      const parsed = salesNoteIssuedSchema.safeParse(await json(response));
      return parsed.success ? ok(parsed.data.salesNote) : err(noAnswer());
    },
  };
}
