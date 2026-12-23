import { z } from "zod";
import { registerPaymentResponseSchema, type OrderAggregateResponse } from "@shared/contracts/orders";
import { walletCandidatesResponseSchema } from "@shared/contracts/wallet-payments";
import { moneySchema } from "@shared/contracts/money";
import type { Money } from "@shared/money";
import { lostResponse } from "@core/app/routes/lost-response";
import { privateFetch } from "@core/app/lib/private-fetch";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";

export type WalletCandidate = z.infer<typeof walletCandidatesResponseSchema>["candidates"][number];
export type CandidatesRead = Readonly<{ kind: "loaded"; candidates: readonly WalletCandidate[] }> | Readonly<{ kind: "failed" }>;

/** What **Es este pago** came back with. `not_sent` never left the browser; `no_answer` may or may not have been applied. */
export type WalletPickOutcome =
  | Readonly<{ kind: "confirmed"; order: OrderAggregateResponse }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "reviewed" }>
  | Readonly<{ kind: "refused"; code: string; balanceDue?: Money }>
  | Readonly<{ kind: "not_sent" }>
  | Readonly<{ kind: "no_answer" }>;

const timeoutMs = 15000;
const errorBodySchema = z.object({ code: z.string(), balanceDue: moneySchema.optional() });
const walletPaymentsPath = (orderId: string, paymentId: string) => `/api/orders/${encodeURIComponent(orderId)}/payments/${encodeURIComponent(paymentId)}`;

/** The read payments that could belong to a pending report. The session cookie authenticates it, as for the other order reads. */
export async function readWalletCandidates(orderId: string, paymentId: string, signal?: AbortSignal): Promise<CandidatesRead> {
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await privateFetch(`${walletPaymentsPath(orderId, paymentId)}/wallet-candidates`, { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) return { kind: "failed" };
    const parsed = walletCandidatesResponseSchema.safeParse(await response.json());
    return parsed.success ? { kind: "loaded", candidates: parsed.data.candidates } : { kind: "failed" };
  } catch { return { kind: "failed" }; }
}

/** Confirms the report with a read payment. Repeating the same pick never records a second payment: core answers PAYMENT_CONFLICT or the stored order. */
export async function pickWalletPayment(orderId: string, paymentId: string, walletPaymentId: string): Promise<WalletPickOutcome> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { kind: "not_sent" };
  let response: Response;
  try {
    response = await privateFetch(`${walletPaymentsPath(orderId, paymentId)}/wallet-match`, { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { ...discountHeaders, Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ walletPaymentId }), signal: AbortSignal.timeout(timeoutMs) });
  } catch (cause) { return lostResponse(cause) === "offline" ? { kind: "not_sent" } : { kind: "no_answer" }; }
  try {
    if (response.ok) {
      const parsed = registerPaymentResponseSchema.safeParse(await response.json());
      return parsed.success ? { kind: "confirmed", order: parsed.data.order } : { kind: "no_answer" };
    }
    if (response.status >= 500) return { kind: "no_answer" };
    const body = errorBodySchema.safeParse(await response.json());
    const code = body.success ? body.data.code : "INVALID_INPUT";
    if (code === "WALLET_PAYMENT_UNAVAILABLE") return { kind: "unavailable" };
    if (code === "PAYMENT_CONFLICT") return { kind: "reviewed" };
    return { kind: "refused", code, ...(body.success && body.data.balanceDue ? { balanceDue: body.data.balanceDue } : {}) };
  } catch { return { kind: "no_answer" }; }
}
