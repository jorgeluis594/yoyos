import { workplacesResponseSchema, type WorkplacesResponse } from "@shared/contracts/branches";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

/** Where the signed-in person works: their branches and warehouses. */
export function createWorkplacesApi(request: Request) {
  return {
    read: async (): Promise<Result<WorkplacesResponse, TransportError>> => {
      const response = await request("/api/workplaces");
      if (!response.success) return response;
      const parsed = workplacesResponseSchema.safeParse(response.data);
      return parsed.success ? ok(parsed.data) : err({ code: "INVALID_RESPONSE", message: "Server returned invalid workplaces data" });
    },
  };
}
