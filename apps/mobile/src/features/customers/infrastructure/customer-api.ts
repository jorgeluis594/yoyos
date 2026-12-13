import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { customerConflictsRequestSchema, customerConflictsResponseSchema, customerSearchRequestSchema, customerSearchResponseSchema } from "@shared/contracts/customers";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

export type CustomerRequestError = Readonly<{ code: "INVALID_INPUT" | "INVALID_RESPONSE" | "REQUEST_FAILED" | "ABORTED"; message: string }>;
export type CustomerSearchResponse = z.output<typeof customerSearchResponseSchema>;
export type CustomerConflictsResponse = z.output<typeof customerConflictsResponseSchema>;
export type CustomerConflictsRequest = z.input<typeof customerConflictsRequestSchema>;

/** Seller customer search and the duplicate check of Nuevo cliente. Searched text travels in the body, never in a URL. */
export function createCustomerApi(request: Request) {
  const post = async <T extends z.ZodType>(path: string, body: unknown, schema: T, signal?: AbortSignal): Promise<Result<z.output<T>, CustomerRequestError>> => {
    const raw = await request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
    if (signal?.aborted) return err({ code: "ABORTED", message: "Request aborted" });
    if (!raw.success) return err({ code: "REQUEST_FAILED", message: raw.error.message });
    const parsed = schema.safeParse(raw.data);
    return parsed.success ? ok(parsed.data) : err({ code: "INVALID_RESPONSE", message: "Unexpected customers response" });
  };
  return {
    search: async (q: string, signal?: AbortSignal): Promise<Result<CustomerSearchResponse, CustomerRequestError>> => {
      const parsed = customerSearchRequestSchema.safeParse({ q });
      return parsed.success ? post("/api/customers/search", parsed.data, customerSearchResponseSchema, signal) : err({ code: "INVALID_INPUT", message: "Invalid search text" });
    },
    conflicts: async (input: CustomerConflictsRequest, signal?: AbortSignal): Promise<Result<CustomerConflictsResponse, CustomerRequestError>> => {
      const parsed = customerConflictsRequestSchema.safeParse(input);
      return parsed.success ? post("/api/customers/conflicts", parsed.data, customerConflictsResponseSchema, signal) : err({ code: "INVALID_INPUT", message: "Invalid customer data" });
    },
  };
}
export type CustomerApi = ReturnType<typeof createCustomerApi>;
