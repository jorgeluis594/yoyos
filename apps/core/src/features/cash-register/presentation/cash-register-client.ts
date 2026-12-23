import type { z } from "zod";
import { localizedPath } from "@core/app/locale";
import { accessRefusalOf, privateFetch, type AccessRefusal } from "@core/app/lib/private-fetch";
import { cashRegisterErrorSchema, closedShiftResponseSchema, expenseResponseSchema, openShiftResponseSchema, registerStateSchema, type CashRegisterAction, type CashRegisterErrorJson,
  type ClosedShiftJson, type OpenShiftJson, type RegisterStateJson, type ShiftAlreadyOpenJson } from "@core/src/features/cash-register/presentation/schemas";

/** Initial value, adjustable: how long a save waits before the screen reports it «in doubt». */
const requestTimeoutMs = 15_000;

/**
 * The data route under the page's own locale: without the prefix, the access guard redirects and the browser repeats a POST as a GET. Resolved on
 * each request, because the screen creates its client on import, also on the server.
 */
const dataPath = (query = "") => localizedPath(window.location.pathname, `/cash-register/data${query}`);

/** NOT_SENT: nothing was saved. IN_DOUBT: it may have been; repeating with the same id is safe. REFUSED_ACCESS: nothing was saved either. */
type Unanswered = Readonly<{ kind: "not_sent" }> | Readonly<{ kind: "in_doubt" }> | Readonly<{ kind: "refused_access"; reason: AccessRefusal }>;
type Sent<T> = Readonly<{ kind: "ok"; body: T }> | Readonly<{ kind: "refused"; error: CashRegisterErrorJson }> | Unanswered;

async function send<T>(input: CashRegisterAction, schema: z.ZodType<T>, fetcher: typeof fetch): Promise<Sent<T>> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { kind: "not_sent" };
  try {
    const response = await fetcher(dataPath(), { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(input), signal: AbortSignal.timeout(requestTimeoutMs) });
    const reason = await accessRefusalOf(response);
    if (reason) return { kind: "refused_access", reason };
    const body: unknown = await response.json();
    if (response.ok) {
      const parsed = schema.safeParse(body);
      return parsed.success ? { kind: "ok", body: parsed.data } : { kind: "in_doubt" };
    }
    const refused = cashRegisterErrorSchema.safeParse(body);
    if (!refused.success) return { kind: "in_doubt" };
    const { code } = refused.data.error;
    // A server failure rolled back or never committed; the person can repeat without risk.
    if (code === "PERSISTENCE_UNAVAILABLE" || code === "INVALID_STORED_DATA" || code === "INVALID_REQUEST") return { kind: "not_sent" };
    return { kind: "refused", error: refused.data.error };
  } catch {
    return { kind: "in_doubt" };
  }
}

export type OpenRegisterOutcome =
  | Readonly<{ kind: "opened"; shift: OpenShiftJson }>
  | Readonly<{ kind: "already_open"; details: ShiftAlreadyOpenJson }>
  /** The id of this attempt belongs to a shift that was already closed: the next one needs a new id. */
  | Readonly<{ kind: "shift_closed" }>
  | Readonly<{ kind: "invalid_amount" }>
  | Unanswered;

export async function openRegisterRequest(input: Readonly<{ shiftId: string; openingAmount: number }>, fetcher: typeof fetch = privateFetch): Promise<OpenRegisterOutcome> {
  const sent = await send({ intent: "open", ...input }, openShiftResponseSchema, fetcher);
  if (sent.kind === "ok") return { kind: "opened", shift: sent.body.shift };
  if (sent.kind !== "refused") return sent;
  if (sent.error.code === "SHIFT_ALREADY_OPEN") return { kind: "already_open", details: sent.error };
  if (sent.error.code === "SHIFT_ALREADY_CLOSED") return { kind: "shift_closed" };
  return sent.error.code === "INVALID_AMOUNT" ? { kind: "invalid_amount" } : { kind: "not_sent" };
}

export type ExpenseOutcome = Sent<Readonly<{ expenseId: string }>>;
export type CloseOutcome = Sent<Readonly<{ shift: ClosedShiftJson }>>;

async function read<T>(path: string, schema: z.ZodType<T>, fetcher: typeof fetch): Promise<Readonly<{ kind: "ok"; body: T }> | Readonly<{ kind: "not_found" | "failed" }>> {
  try {
    const response = await fetcher(path, { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(requestTimeoutMs) });
    if (response.status === 404) return { kind: "not_found" };
    const parsed = response.ok ? schema.safeParse(await response.json()) : null;
    return parsed?.success ? { kind: "ok", body: parsed.data } : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

/** What the «Caja» screen asks of the server. */
export const cashRegisterClient = (fetcher: typeof fetch = privateFetch) => ({
  open: (input: Readonly<{ shiftId: string; openingAmount: number }>) => openRegisterRequest(input, fetcher),
  /** `null` when the register could not be read: that is never «closed». */
  read: async (): Promise<RegisterStateJson | null> => {
    const answer = await read(dataPath(), registerStateSchema, fetcher);
    return answer.kind === "ok" ? answer.body : null;
  },
  readShift: (shiftId: string) => read(dataPath(`?${new URLSearchParams({ shiftId })}`), closedShiftResponseSchema, fetcher),
  recordExpense: (input: Readonly<{ expenseId: string; shiftId: string; amount: number; motive: string }>): Promise<ExpenseOutcome> =>
    send({ intent: "expense", ...input }, expenseResponseSchema, fetcher),
  voidExpense: (expenseId: string): Promise<ExpenseOutcome> => send({ intent: "void_expense", expenseId }, expenseResponseSchema, fetcher),
  close: (input: Readonly<{ shiftId: string; countedAmount: number; expectedCash: number }>): Promise<CloseOutcome> =>
    send({ intent: "close", ...input }, closedShiftResponseSchema, fetcher),
});
export type CashRegisterClient = ReturnType<typeof cashRegisterClient>;
