import { useCallback, useEffect, useMemo, useState } from "react";
import { webPaymentMethodsResponseSchema } from "@shared/contracts/payment-methods";
import type { PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";
import { privateFetch } from "@core/app/lib/private-fetch";

const timeoutMs = 15000;
type Loaded = Readonly<{ kind: "loading" }> | Readonly<{ kind: "unavailable" }> | Extract<PaymentMethodsState, { kind: "ready" }>;

/** Reads the company's method list once the screen mounts. A failed read is «unavailable» until **Reintentar**; a loaded list stays. */
export async function readPaymentMethods(fetcher: typeof fetch = privateFetch, signal?: AbortSignal): Promise<Loaded> {
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetcher("/api/company/payment-methods?include=card", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) return { kind: "unavailable" };
    const parsed = webPaymentMethodsResponseSchema.safeParse(await response.json());
    return parsed.success ? { kind: "ready", methods: parsed.data.methods } : { kind: "unavailable" };
  } catch { return { kind: "unavailable" }; }
}

export function usePaymentMethods(): PaymentMethodsState {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Loaded>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    void readPaymentMethods(privateFetch, controller.signal).then((next) => { if (!controller.signal.aborted) setState(next); });
    return () => controller.abort();
  }, [attempt]);
  const retry = useCallback(() => { setState({ kind: "loading" }); setAttempt((count) => count + 1); }, []);
  return useMemo(() => state.kind === "unavailable" ? { kind: "unavailable", retry } : state, [state, retry]);
}
