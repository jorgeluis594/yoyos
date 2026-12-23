import { cashRegisterErrorSchema, openShiftResponseSchema, type OpenShiftJson, type ShiftAlreadyOpenJson } from "@core/src/features/cash-register/presentation/schemas";

/** Initial value, adjustable: how long a save waits before the screen reports it «in doubt». */
const requestTimeoutMs = 15_000;

export type OpenRegisterOutcome =
  | Readonly<{ kind: "opened"; shift: OpenShiftJson }>
  | Readonly<{ kind: "already_open"; details: ShiftAlreadyOpenJson }>
  | Readonly<{ kind: "invalid_amount" }>
  /** NOT_SENT: nothing was saved. IN_DOUBT: it may have been; repeating with the same id is safe. */
  | Readonly<{ kind: "not_sent" }>
  | Readonly<{ kind: "in_doubt" }>;

export async function openRegisterRequest(input: Readonly<{ shiftId: string; openingAmount: number }>, fetcher: typeof fetch = fetch): Promise<OpenRegisterOutcome> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { kind: "not_sent" };
  try {
    const response = await fetcher("/cash-register/data", { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ intent: "open", ...input }),
      signal: AbortSignal.timeout(requestTimeoutMs) });
    const body: unknown = await response.json();
    if (response.ok) {
      const parsed = openShiftResponseSchema.safeParse(body);
      return parsed.success ? { kind: "opened", shift: parsed.data.shift } : { kind: "in_doubt" };
    }
    const refused = cashRegisterErrorSchema.safeParse(body);
    if (!refused.success) return { kind: "in_doubt" };
    const { error } = refused.data;
    if (error.code === "SHIFT_ALREADY_OPEN") return { kind: "already_open", details: error };
    if (error.code === "INVALID_AMOUNT") return { kind: "invalid_amount" };
    // A server failure rolled back or never committed; the person can repeat without risk.
    return { kind: "not_sent" };
  } catch {
    return { kind: "in_doubt" };
  }
}
