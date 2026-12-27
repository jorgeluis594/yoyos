import { z } from "zod";
import { typedAmount } from "@shared/in-store-payment-rows";
import type { SaleVoucher } from "@shared/in-store-sale";
import { customerInputOf } from "@mobile/features/orders/domain/order-draft";
import type { KeptCharge } from "@mobile/features/in-store-sales/domain/kept-charge";
import type { RefusedCharge, SaleRead, Sending, VoucherRequested } from "@mobile/features/in-store-sales/domain/settled-charge";
import { catalogResponseSchema, chargeRefusalSchema, chargeRequestSchema, saleOptionsResponseSchema, saleResponseSchema, stockResponseSchema, voucherResponseSchema } from "@shared/contracts/in-store-sales";
import { webPaymentMethodsResponseSchema } from "@shared/contracts/payment-methods";
import { err, ok } from "@shared/functional";
import type { SaleMethod } from "@shared/in-store-payment-rows";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { CatalogPart, CatalogQuery, SaleOptions, SaleReadError, StockUnits } from "@mobile/features/in-store-sales/domain/sale-reads";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

export const requestTimeoutMs = 15_000;
/** The most variants core answers the units of in one read. */
const stockIdsPerRead = 200;
/** The limit of one read of a sale while a charge is verified. */
export const saleReadTimeoutMs = 5_000;

const accessRefusals = ["UNAUTHENTICATED", "ACCESS_DEACTIVATED", "PERMISSION_DENIED", "FEATURE_OFF"] as const;
const accessRefusal = z.object({ code: z.enum(accessRefusals) });

/** Why core refused; `null` when the failure is not an answer of core, so nobody knows what happened. */
function refusalOf(error: TransportError): RefusedCharge | null {
  if (!error.http || error.http.status >= 500) return null;
  if (error.code === "RATE_LIMITED") return { code: "RATE_LIMITED" };
  const access = accessRefusal.safeParse(error.http.body);
  if (access.success) return access.data;
  const refusal = chargeRefusalSchema.safeParse(error.http.body);
  return refusal.success ? refusal.data : null;
}

/** A request given up after `ms`. */
async function within<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try { return await run(controller.signal); }
  finally { clearTimeout(timer); }
}

const post = (body: unknown, signal: AbortSignal): RequestInit =>
  ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });

/** The request a kept charge sends, the same every time it is sent. */
function chargeRequestOf({ attempt, shiftId, seller, sent, customer, lines, rows }: KeptCharge) {
  return chargeRequestSchema.safeParse({
    orderId: attempt.orderId, shiftId, sellerId: seller.id, expectedTotal: sent.total, voucher: sent.voucher,
    ...(customer ? { customer: customerInputOf(customer) } : {}),
    items: lines.map((line) => ({ variantId: line.variant.variantId, quantity: line.quantity })),
    payments: rows.map((row, index) => ({ paymentId: attempt.paymentIds[index], paymentMethodId: row.paymentMethodId,
      amount: { amount: typedAmount(row.amount), currency: sent.total.currency } })),
  });
}

const branchParam = (branchId: string | null): Record<string, string> => branchId ? { branchId } : {};

export function createSaleApi(request: Request) {
  /** A read that is given up: by the screen through `signal`, or by the time limit. */
  async function read<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<Result<T, SaleReadError>> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort);
    const timer = setTimeout(abort, requestTimeoutMs);
    try {
      const response = await request(path, { signal: controller.signal });
      if (!response.success) {
        const refusal = z.object({ code: z.literal("BRANCH_NOT_ALLOWED") }).safeParse(response.error.http?.body);
        return err({ code: refusal.success ? "BRANCH_NOT_ALLOWED" : "UNAVAILABLE", message: response.error.message });
      }
      const parsed = schema.safeParse(response.data);
      return parsed.success ? ok(parsed.data) : err({ code: "UNAVAILABLE", message: "Server returned an invalid answer" });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  return {
    send: (charge: KeptCharge): Promise<Sending> => within(requestTimeoutMs, async (signal) => {
      const body = chargeRequestOf(charge);
      // What the contract does not take is never sent, so it is a refusal and not a doubt.
      if (!body.success) return { kind: "refused", error: { code: "INVALID_SALE" } };
      const response = await request("/api/in-store-sales", post(body.data, signal));
      if (response.success) {
        const parsed = saleResponseSchema.safeParse(response.data);
        return parsed.success ? { kind: "recorded", sale: parsed.data.sale } : { kind: "lost" };
      }
      const error = refusalOf(response.error);
      if (!error) return { kind: "lost" };
      return error.code === "ORDER_ALREADY_EXISTS" ? { kind: "recorded_before" } : { kind: "refused", error };
    }),
    readSale: (orderId: string): Promise<SaleRead> => within(saleReadTimeoutMs, async (signal) => {
      const response = await request(`/api/in-store-sales/${encodeURIComponent(orderId)}`, { signal });
      if (response.success) {
        const parsed = saleResponseSchema.safeParse(response.data);
        return parsed.success ? { kind: "found", sale: parsed.data.sale } : { kind: "unreadable", reason: "no_answer" };
      }
      const { http } = response.error;
      if (z.object({ code: z.literal("ORDER_NOT_FOUND") }).safeParse(http?.body).success) return { kind: "missing" };
      return { kind: "unreadable", reason: http && accessRefusal.safeParse(http.body).success ? "no_access" : "no_answer" };
    }),
    requestVoucher: (orderId: string, documentId: string, voucher: Exclude<SaleVoucher, { kind: "none" }>, customerName: string): Promise<VoucherRequested | "lost"> =>
      within(requestTimeoutMs, async (signal) => {
        const response = await request(`/api/in-store-sales/${encodeURIComponent(orderId)}/voucher`, post({ documentId, voucher, customerName }, signal));
        if (response.success) return voucherResponseSchema.safeParse(response.data).success ? "issued" : "lost";
        const status = response.error.http?.status;
        return status !== undefined && status < 500 ? "failed" : "lost";
      }),
    catalog: ({ branchId, text, category, after }: CatalogQuery, signal?: AbortSignal): Promise<Result<CatalogPart, SaleReadError>> => {
      const query = new URLSearchParams({ text, ...(category ? { category } : {}), ...(after ? { after } : {}), ...branchParam(branchId) });
      return read(`/api/in-store-sales/catalog?${query}`, catalogResponseSchema, signal);
    },
    stock: async (branchId: string | null, variantIds: readonly string[]): Promise<Result<StockUnits, SaleReadError>> => {
      const parts = Array.from({ length: Math.ceil(variantIds.length / stockIdsPerRead) },
        (_, index) => variantIds.slice(index * stockIdsPerRead, (index + 1) * stockIdsPerRead));
      const lines: StockUnits[number][] = [];
      for (const ids of parts) {
        const query = new URLSearchParams({ ids: ids.join(","), ...branchParam(branchId) });
        const result = await read(`/api/in-store-sales/stock?${query}`, stockResponseSchema);
        if (!result.success) return result;
        lines.push(...result.data.lines);
      }
      return ok(lines);
    },
    options: (branchId: string | null): Promise<Result<SaleOptions, SaleReadError>> =>
      read(`/api/in-store-sales/options?${new URLSearchParams(branchParam(branchId))}`, saleOptionsResponseSchema),
    /** All the business's methods, cards included. This list never enters the cache of «Nueva venta». */
    methods: async (): Promise<Result<readonly SaleMethod[], SaleReadError>> => {
      const result = await read("/api/company/payment-methods?include=card", webPaymentMethodsResponseSchema);
      return result.success ? ok(result.data.methods.map(({ id, name, kind }) => ({ id, name, kind }))) : result;
    },
  };
}
