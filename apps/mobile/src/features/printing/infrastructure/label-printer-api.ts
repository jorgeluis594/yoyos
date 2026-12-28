import { z } from "zod";
import {
  labelPrinterResponseSchema, refreshLabelPrinterAddressResponseSchema, type RefreshLabelPrinterAddressBody, type SaveLabelPrinterBody,
} from "@shared/contracts/label-printer";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { StorePrinterApi, StorePrinterApiError, StoredLabelPrinter } from "@mobile/features/printing/application/store-printer";
import type { TransportError } from "@/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const path = "/api/label-printer";
const json = (method: "PUT" | "PATCH", body: SaveLabelPrinterBody | RefreshLabelPrinterAddressBody): RequestInit =>
  ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const refusalSchema = z.object({ body: z.object({ code: z.string() }) });
const invalidResponse = () => err<StorePrinterApiError>({ code: "INVALID_RESPONSE", message: "Server returned invalid printer data" });

/** The code core answered, which says more than the transport's. */
const failure = (error: TransportError) => {
  const refusal = refusalSchema.safeParse(error.http);
  return err<StorePrinterApiError>({ code: refusal.success ? refusal.data.body.code : error.code, message: error.message });
};

const state = (response: Result<unknown, TransportError>): Result<StoredLabelPrinter, StorePrinterApiError> => {
  if (!response.success) return failure(response.error);
  const parsed = labelPrinterResponseSchema.safeParse(response.data);
  return parsed.success ? ok(parsed.data) : invalidResponse();
};

export function createLabelPrinterApi(request: Request): StorePrinterApi {
  return {
    read: async (branchId) => state(await request(branchId ? `${path}?branchId=${encodeURIComponent(branchId)}` : path)),
    save: async (branchId, printer) => state(await request(path, json("PUT", { branchId, printer }))),
    updateAddress: async (input) => {
      const response = await request(`${path}/address`, json("PATCH", input));
      if (!response.success) return failure(response.error);
      const parsed = refreshLabelPrinterAddressResponseSchema.safeParse(response.data);
      return parsed.success ? ok(parsed.data.updated) : invalidResponse();
    },
  };
}
