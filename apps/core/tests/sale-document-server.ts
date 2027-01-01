import { vi } from "vitest";
import type { Result } from "@shared/result";

type Failure = Readonly<{ code: string; message: string; preview?: unknown; salesNotePreview?: unknown; issues?: unknown }>;
type Answer = Promise<Result<unknown, Failure>>;
/** What core does on the sale document and nota de venta routes of an order, one function per request. */
export type SaleDocumentServer = Readonly<{
  read: () => Answer;
  preview: (kind: "consumer" | "business") => Answer;
  issue: (request: { saleDocumentId: string; kind: string; buyer: Record<string, string>; expectedDigest: string }) => Answer;
  check: (saleDocumentId: string) => Answer;
  download: (saleDocumentId: string, file: string) => Answer;
}>;
export type SalesNoteServer = Readonly<{ preview: () => Answer; issue: (request: { documentId: string; customerName: string; expectedDigest: string }) => Answer }>;

export type TaxDocumentServer = Readonly<{ read: () => Answer; handedOver: () => Answer }>;

export const taxDocumentPath = "/api/orders/o/tax-document";
export const saleDocumentsPath = "/es-PE/orders/o/sale-documents";
export const salesNotePath = "/es-PE/orders/o/sales-note";

/** A failure is core's typed refusal; `no_answer` is a request the network lost. */
async function respond(answer: Answer, body: (data: unknown) => unknown = (data) => data): Promise<Response> {
  const result = await answer;
  if (result.success) return Response.json(body(result.data));
  const { code, message, preview, salesNotePreview, issues } = result.error;
  if (code === "no_answer") throw new TypeError("Failed to fetch");
  return Response.json({ error: { code, message, preview: salesNotePreview ?? preview, issues } }, { status: 409 });
}

export function serveSaleDocuments(documents: SaleDocumentServer, note?: SalesNoteServer, automatic?: TaxDocumentServer) {
  Object.assign(URL, { createObjectURL: () => "blob:file", revokeObjectURL: () => {} });
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const { intent, ...body } = init?.body ? JSON.parse(String(init.body)) : { intent: undefined };
    if (url === taxDocumentPath) return respond(automatic!.read());
    if (url === `${taxDocumentPath}/handed-over`) {
      const recorded = await respond(automatic!.handedOver());
      return recorded.ok ? new Response(null, { status: 204 }) : recorded;
    }
    if (url === salesNotePath) return intent === "preview" ? respond(note!.preview()) : respond(note!.issue(body), (salesNote) => ({ salesNote }));
    if (url === `${saleDocumentsPath}/check`) return respond(documents.check(body.saleDocumentId));
    if (url === saleDocumentsPath) return respond(intent === "preview" ? documents.preview(body.kind) : intent === "issue" ? documents.issue(body) : documents.read());
    const [id, file] = url.slice(saleDocumentsPath.length + 1).split("/");
    return respond(documents.download(id!, file!));
  });
  vi.stubGlobal("fetch", fetchStub);
  return fetchStub;
}
