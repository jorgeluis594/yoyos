import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { privateFetch } from "@core/app/lib/private-fetch";
import { stockAdjustmentResponseSchema, stockApiErrorSchema, stockVariantSearchResponseSchema,
  type StockAdjustmentRequest, type StockAdjustmentResponse, type StockApiError, type StockVariantSearchResponse } from "@shared/contracts/stock";

/** What happened to a sent adjustment, from the seller's side of the connection. */
export type SendOutcome =
  | Readonly<{ kind: "saved"; response: StockAdjustmentResponse }>
  | Readonly<{ kind: "already_recorded" }>
  /** A known refusal (422): nothing was saved and the error names the rows. */
  | Readonly<{ kind: "rejected"; error: StockApiError }>
  /** The server answered that it did not save it (unavailable, invalid, internal error). */
  | Readonly<{ kind: "not_saved" }>
  /** The request never left the device. */
  | Readonly<{ kind: "not_sent" }>
  /** It left and no usable answer came back: it may or may not be saved. */
  | Readonly<{ kind: "in_doubt" }>;

export type SendAdjustment = (request: StockAdjustmentRequest, signal: AbortSignal) => Promise<SendOutcome>;
export type SearchFailure = Readonly<{ code: "SEARCH_FAILED"; message: string }>;
export type SearchVariants = (search: string, signal: AbortSignal) => Promise<Result<StockVariantSearchResponse["products"], SearchFailure>>;

const failed: SearchFailure = { code: "SEARCH_FAILED", message: "Unable to search variants" };
const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return undefined; }
}

/** `POST /api/stock/adjustments` with the session cookie. The caller owns the deadline through `signal`: a response that comes after it is not heard. */
export const sendAdjustment: SendAdjustment = async (request, signal) => {
  if (offline()) return { kind: "not_sent" };
  let response: Response;
  try {
    response = await privateFetch("/api/stock/adjustments", { method: "POST", credentials: "same-origin", cache: "no-store", signal,
      headers: { "content-type": "application/json" }, body: JSON.stringify(request) });
  } catch {
    return offline() ? { kind: "not_sent" } : { kind: "in_doubt" };
  }
  const body = await readJson(response);
  if (response.status === 201) {
    const parsed = stockAdjustmentResponseSchema.safeParse(body);
    return parsed.success ? { kind: "saved", response: parsed.data } : { kind: "in_doubt" };
  }
  const error = stockApiErrorSchema.safeParse(body);
  // A gateway answer (no stock error body) says nothing about the server's transaction.
  if (!error.success) return { kind: "in_doubt" };
  if (response.status === 409 && error.data.code === "ADJUSTMENT_ALREADY_RECORDED") return { kind: "already_recorded" };
  if (response.status === 422) return { kind: "rejected", error: error.data };
  return { kind: "not_saved" };
};

/** `GET /api/stock/variants?search=`: products with every variant, its stock and status. */
export const searchVariants: SearchVariants = async (search, signal) => {
  try {
    const response = await privateFetch(`/api/stock/variants?${new URLSearchParams({ search })}`, { credentials: "same-origin", cache: "no-store", signal });
    if (!response.ok) return err(failed);
    const parsed = stockVariantSearchResponseSchema.safeParse(await response.json());
    return parsed.success ? ok(parsed.data.products) : err(failed);
  } catch {
    return err(failed);
  }
};
