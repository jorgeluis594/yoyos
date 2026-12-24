import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { webPaymentMethodsResponseSchema } from "@shared/contracts/payment-methods";
import type { PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";
import { privateFetch } from "@core/app/lib/private-fetch";
import { requestJson } from "@core/app/lib/request";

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
  // The key, address and shape of «Medios de cobro», which asks the same list.
  const { data, isError, refetch } = useQuery({ queryKey: ["payment-methods"],
    queryFn: ({ signal }) => requestJson("/api/company/payment-methods?include=card", webPaymentMethodsResponseSchema, { signal }) });
  // A list that was read stays through a failed re-read.
  return useMemo((): PaymentMethodsState => data ? { kind: "ready", methods: data.methods }
    : isError ? { kind: "unavailable", retry: () => void refetch() } : { kind: "loading" }, [data, isError, refetch]);
}
