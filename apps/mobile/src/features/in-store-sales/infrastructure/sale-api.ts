import { z } from "zod";
import { catalogResponseSchema, saleOptionsResponseSchema, stockResponseSchema } from "@shared/contracts/in-store-sales";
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
