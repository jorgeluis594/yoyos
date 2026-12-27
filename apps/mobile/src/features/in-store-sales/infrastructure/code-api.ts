import { z } from "zod";
import { codeResponseSchema } from "@shared/contracts/in-store-sales";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { FindCode } from "@mobile/features/in-store-sales/application/look-up-scanned-code";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

export const codeTimeoutMs = 15_000;

export function createCodeApi(request: Request) {
  const find: FindCode = async (code, branchId) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), codeTimeoutMs);
    try {
      const query = new URLSearchParams({ code, ...(branchId ? { branchId } : {}) });
      const response = await request(`/api/in-store-sales/codes?${query}`, { signal: controller.signal });
      if (!response.success) {
        const refusal = z.object({ code: z.literal("BRANCH_NOT_ALLOWED") }).safeParse(response.error.http?.body);
        return err({ code: refusal.success ? "BRANCH_NOT_ALLOWED" as const : "UNAVAILABLE" as const, message: response.error.message });
      }
      const parsed = codeResponseSchema.safeParse(response.data);
      return parsed.success ? ok(parsed.data.match) : err({ code: "UNAVAILABLE" as const, message: "Server returned an invalid answer" });
    } finally {
      clearTimeout(timer);
    }
  };
  return { find };
}
