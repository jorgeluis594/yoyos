import type { z } from "zod";
import { localizedPath } from "@core/app/locale";
import { refusalOf, type AccessRefusal } from "@core/app/lib/access-refusal";
import { jsonBody, requestJson, RequestError } from "@core/app/lib/request";
import { cashRegisterErrorSchema, type CashRegisterAction, type CashRegisterErrorJson } from "@core/src/features/cash-register/presentation/schemas";
import { closedShiftResponseSchema, expenseResponseSchema, openShiftResponseSchema, registerStateSchema } from "@shared/contracts/cash-register";

/** The data route under the page's own locale: without the prefix, the access guard redirects and the browser repeats a POST as a GET. */
const dataPath = (query = "") => localizedPath(window.location.pathname, `/cash-register/data${query}`);

/** The register of a branch; `null` while the business has no branches. */
export const registerQuery = (branchId: string | null) => ({ queryKey: ["cash-register", "register", branchId],
  queryFn: ({ signal }: { signal: AbortSignal }) => requestJson(dataPath(branchId ? `?${new URLSearchParams({ branch: branchId })}` : ""), registerStateSchema, { signal }) });
/** One closed shift; `404` while it is still open or unknown. */
export const closedShiftQuery = (shiftId: string) => ({ queryKey: ["cash-register", "shift", shiftId],
  queryFn: ({ signal }: { signal: AbortSignal }) => requestJson(dataPath(`?${new URLSearchParams({ shiftId })}`), closedShiftResponseSchema, { signal }) });

const save = <T>(schema: z.ZodType<T>) => ({ mutationFn: (input: CashRegisterAction) => requestJson(dataPath(), schema, jsonBody("POST", input)) });
export const openRegisterMutation = save(openShiftResponseSchema);
export const expenseMutation = save(expenseResponseSchema);
export const closeRegisterMutation = save(closedShiftResponseSchema);

export type RegisterRefusal = Readonly<{ kind: "not_sent" }> | Readonly<{ kind: "in_doubt" }> | Readonly<{ kind: "refused_access"; reason: AccessRefusal }>
  | Readonly<{ kind: "refused"; error: CashRegisterErrorJson }>;

/** What a failed save says. `not_sent`: nothing was saved. `in_doubt`: it may have been; repeating with the same id is safe. */
export function registerRefusal(error: unknown): RegisterRefusal {
  const reason = refusalOf(error);
  if (reason) return { kind: "refused_access", reason };
  if (error instanceof RequestError && error.status === 0) return { kind: "not_sent" };
  const body = cashRegisterErrorSchema.safeParse(error instanceof RequestError ? error.body : null);
  if (!body.success) return { kind: "in_doubt" };
  const { code } = body.data.error;
  // A server failure rolled back or never committed; the person can repeat without risk.
  return code === "PERSISTENCE_UNAVAILABLE" || code === "INVALID_STORED_DATA" || code === "INVALID_REQUEST" ? { kind: "not_sent" } : { kind: "refused", error: body.data.error };
}
