import { closedShiftResponseSchema, expenseResponseSchema, openShiftResponseSchema, registerRefusalSchema, registerStateSchema, shiftListSchema } from "@shared/contracts/cash-register";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { z } from "zod";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { RegisterApi, RegisterFailure } from "../application/register-operations";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

export const requestTimeoutMs = 15_000;

/** Failures raised on the phone before anything left it. */
const neverLeftThePhone = new Set<TransportError["code"]>(["UNAUTHENTICATED", "COMPANY_REQUIRED", "INVALID_COMPANY", "SECURE_STORAGE_ERROR"]);

/** A code of core, or a lost answer: an answer without a code, a 5xx or a network failure, unless core says nothing was saved. */
function failureOf(error: TransportError): RegisterFailure {
  const status = error.http?.status;
  const { message } = error;
  if (status === undefined) return { message, kind: neverLeftThePhone.has(error.code) ? "not_sent" : "lost" };
  const body = registerRefusalSchema.safeParse(error.http?.body);
  if (status >= 500) {
    const code = body.success ? body.data.code : null;
    return { message, kind: code === "PERSISTENCE_UNAVAILABLE" || code === "INVALID_STORED_DATA" ? "not_sent" : "lost" };
  }
  // Access refusals and too many requests are answers too: nothing was saved.
  return body.success && body.data.code !== "INVALID_REQUEST" ? { message, kind: "refused", refusal: body.data } : { message, kind: "not_sent" };
}

export function createRegisterApi(request: Request): RegisterApi {
  async function call<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<Result<T, RegisterFailure>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    const init: RequestInit = body === undefined ? { signal: controller.signal }
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: controller.signal };
    try {
      const response = await request(`/api/cash-register${path}`, init);
      if (!response.success) return err(failureOf(response.error));
      const parsed = schema.safeParse(response.data);
      return parsed.success ? ok(parsed.data) : err({ kind: "lost", message: "Server returned an invalid register answer" });
    } finally { clearTimeout(timer); }
  }
  const done = async <T>(result: Promise<Result<T, RegisterFailure>>): Promise<Result<null, RegisterFailure>> => {
    const answer = await result;
    return answer.success ? ok(null) : answer;
  };
  const branch = (branchId: string | null): Record<string, string> => branchId ? { branchId } : {};
  const query = (params: Record<string, string>) => { const text = String(new URLSearchParams(params)); return text ? `?${text}` : ""; };
  const segment = encodeURIComponent;

  return {
    readRegister: (branchId) => call(`/register${query(branch(branchId))}`, registerStateSchema),
    readShift: async (shiftId) => {
      const answer = await call(`/shifts/${segment(shiftId)}`, closedShiftResponseSchema);
      return answer.success ? ok(answer.data.shift) : answer;
    },
    listShifts: (page, branchId) => call(`/shifts${query({ page: String(page), ...branch(branchId) })}`, shiftListSchema),
    open: ({ shiftId, openingAmount, branchId }) => done(call("/shifts", openShiftResponseSchema, { shiftId, openingAmount, ...branch(branchId) })),
    recordExpense: ({ shiftId, expenseId, amount, motive }) => done(call(`/shifts/${segment(shiftId)}/expenses`, expenseResponseSchema, { expenseId, amount, motive })),
    voidExpense: (expenseId) => done(call(`/expenses/${segment(expenseId)}/void`, expenseResponseSchema, {})),
    close: async ({ shiftId, countedAmount, expectedCash }) => {
      const answer = await call(`/shifts/${segment(shiftId)}/close`, closedShiftResponseSchema, { countedAmount, expectedCash });
      return answer.success ? ok(answer.data.shift) : answer;
    },
  };
}
