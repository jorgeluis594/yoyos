import { z } from "zod";
import { refusalOf, type AccessRefusal } from "@core/app/lib/access-refusal";
import { jsonBody, requestFile, requestJson, RequestError } from "@core/app/lib/request";
import { saleDocumentCardSchema } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { saleDocumentPreviewSchema, salesNoteIssuedSchema, salesNotePreviewSchema, type IssueRequest, type SalesNoteIssueRequest, type SalesNotePreviewJson, type SaleDocumentPreviewJson } from "@core/src/features/invoicing/presentation/schemas";

/** The seller's requests to the order's sale documents route (`…/orders/:orderId/sale-documents`, with the check and the files under it) and its nota de venta route (`…/sales-note`). */

export type SaleDocumentFile = "pdf" | "xml";
const timeoutMs = 40000;

/** The card as core has it now; also the one-off verification of a save, under a key no other read has. */
export const saleDocumentCardRead = (path: string) => ({ queryKey: ["orders", "sale-document-verification", path],
  queryFn: ({ signal }: { signal: AbortSignal }) => requestJson(path, saleDocumentCardSchema, { signal, timeoutMs }) });
export const saleDocumentPreviewQuery = (path: string, kind: "consumer" | "business") => ({ queryKey: ["orders", "sale-document-preview", path, kind],
  queryFn: ({ signal }: { signal: AbortSignal }) => requestJson(path, saleDocumentPreviewSchema, { ...jsonBody("POST", { intent: "preview", kind }), signal, timeoutMs }) });
export const salesNotePreviewQuery = (path: string) => ({ queryKey: ["orders", "sales-note-preview", path],
  queryFn: ({ signal }: { signal: AbortSignal }) => requestJson(path, salesNotePreviewSchema, { ...jsonBody("POST", { intent: "preview" }), signal, timeoutMs }) });

export const issueSaleDocumentMutation = { mutationFn: ({ path, ...request }: Omit<IssueRequest, "intent"> & Readonly<{ path: string }>) =>
  requestJson(path, saleDocumentCardSchema, { ...jsonBody("POST", { intent: "issue", ...request }), timeoutMs }) };
export const issueSalesNoteMutation = { mutationFn: ({ path, ...request }: SalesNoteIssueRequest & Readonly<{ path: string }>) =>
  requestJson(path, salesNoteIssuedSchema, { ...jsonBody("POST", { intent: "issue", ...request }), timeoutMs }) };
export const checkSaleDocumentMutation = (path: string) => ({ mutationFn: (saleDocumentId: string) =>
  requestJson(`${path}/check`, saleDocumentCardSchema, { ...jsonBody("POST", { saleDocumentId }), timeoutMs }) });

/** Fetches the file and hands it to the browser; fails without side effects. */
export const saleDocumentFileMutation = (path: string) => ({ mutationFn: async ({ id, file, filename }: Readonly<{ id: string; file: SaleDocumentFile; filename: string }>) => {
  const { blob } = await requestFile(`${path}/${encodeURIComponent(id)}/${file}`, { timeoutMs });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
} });

const refusedBodySchema = z.object({ error: z.object({ code: z.string(), preview: z.unknown().optional(), issues: z.unknown().optional() }) });
const issuesSchema = z.array(z.object({ field: z.string(), rule: z.string() }));
export type SaleDocumentRefusal = Readonly<{ code: string; access?: AccessRefusal; preview?: SaleDocumentPreviewJson; salesNotePreview?: SalesNotePreviewJson; issues?: z.infer<typeof issuesSchema> }>;

/** What a failed request says. `IN_DOUBT`: no answer, or one that cannot be read, so it may or may not have reached core. */
export function saleDocumentRefusal(error: unknown): SaleDocumentRefusal {
  const access = refusalOf(error);
  if (access) return { code: "REFUSED_ACCESS", access };
  const body = refusedBodySchema.safeParse(error instanceof RequestError ? error.body : null);
  if (!body.success) return { code: "IN_DOUBT" };
  const { code, preview, issues } = body.data.error;
  return { code, preview: saleDocumentPreviewSchema.safeParse(preview).data, salesNotePreview: salesNotePreviewSchema.safeParse(preview).data, issues: issuesSchema.safeParse(issues).data };
}
