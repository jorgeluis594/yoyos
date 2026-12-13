import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { receiptCardSchema, type ReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";
import { receiptPreviewSchema, type IssueRequest, type ReceiptPreviewJson } from "@core/src/features/invoicing/presentation/schemas";

/** `no_answer`: the request may or may not have reached core. Any other code is core's refusal, with the preview an `ORDER_CHANGED` carries and the buyer issues of an `INVALID_BUYER`. */
export type ReceiptApiError = Readonly<{ code: string; message: string; preview?: ReceiptPreviewJson; issues?: readonly Readonly<{ field: string; rule: string }>[] }>;
export type ReceiptFile = "pdf" | "xml";

/** The seller's calls to the order's receipt routes. The card and the dialog take it as a prop so their tests run on fakes. */
export type ReceiptApi = Readonly<{
  read: () => Promise<Result<ReceiptCardJson, ReceiptApiError>>;
  preview: (receiptKind: "consumer" | "business") => Promise<Result<ReceiptPreviewJson, ReceiptApiError>>;
  issue: (request: Omit<IssueRequest, "intent">) => Promise<Result<ReceiptCardJson, ReceiptApiError>>;
  check: (receiptId: string) => Promise<Result<ReceiptCardJson, ReceiptApiError>>;
  /** Fetches the file and hands it to the browser; fails without side effects. */
  download: (receiptId: string, file: ReceiptFile, filename: string) => Promise<Result<null, ReceiptApiError>>;
}>;

const timeoutMs = 40000;
const noAnswer = (): ReceiptApiError => ({ code: "no_answer", message: "No answer" });

async function send(url: string, init: RequestInit): Promise<Response | null> {
  try { return await fetch(url, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(timeoutMs), ...init }); } catch { return null; }
}
async function json(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return undefined; }
}

async function refusal(response: Response): Promise<ReceiptApiError> {
  const body = await json(response);
  const error = typeof body === "object" && body !== null && "error" in body && typeof body.error === "object" && body.error !== null ? body.error as Record<string, unknown> : null;
  if (!error || typeof error.code !== "string") return { code: response.status >= 500 ? "UNAVAILABLE" : "UNREADABLE", message: "Unreadable answer" };
  const preview = receiptPreviewSchema.safeParse(error.preview);
  const issues = Array.isArray(error.issues) ? error.issues.filter((issue): issue is { field: string; rule: string } => typeof issue?.field === "string" && typeof issue?.rule === "string") : undefined;
  return { code: error.code, message: typeof error.message === "string" ? error.message : error.code, ...(preview.success ? { preview: preview.data } : {}), ...(issues ? { issues } : {}) };
}

async function readCard(response: Response | null): Promise<Result<ReceiptCardJson, ReceiptApiError>> {
  if (!response) return err(noAnswer());
  if (!response.ok) return err(await refusal(response));
  const parsed = receiptCardSchema.safeParse(await json(response));
  return parsed.success ? ok(parsed.data) : err(noAnswer());
}

const post = (url: string, body: unknown) => send(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** `receiptPath` is the order's receipt route (`…/orders/:orderId/receipt`); the check and the files hang from it. */
export function webReceiptApi(receiptPath: string): ReceiptApi {
  return {
    read: async () => readCard(await send(receiptPath, {})),
    preview: async (receiptKind) => {
      const response = await post(receiptPath, { intent: "preview", receiptKind });
      if (!response) return err(noAnswer());
      if (!response.ok) return err(await refusal(response));
      const parsed = receiptPreviewSchema.safeParse(await json(response));
      return parsed.success ? ok(parsed.data) : err(noAnswer());
    },
    issue: async (request) => readCard(await post(receiptPath, { intent: "issue", ...request })),
    check: async (receiptId) => readCard(await post(`${receiptPath}/check`, { receiptId })),
    download: async (receiptId, file, filename) => {
      const response = await send(`${receiptPath}/${encodeURIComponent(receiptId)}/${file}`, {});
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
