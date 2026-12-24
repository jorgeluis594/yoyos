import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { webPaymentMethodsResponseSchema } from "@shared/contracts/payment-methods";
import type { PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";
import { requestJson } from "@core/app/lib/request";

export function usePaymentMethods(): PaymentMethodsState {
  // The key, address and shape of «Medios de cobro», which asks the same list.
  const { data, isError, refetch } = useQuery({ queryKey: ["payment-methods"],
    queryFn: ({ signal }) => requestJson("/api/company/payment-methods?include=card", webPaymentMethodsResponseSchema, { signal }) });
  // A list that was read stays through a failed re-read.
  return useMemo((): PaymentMethodsState => data ? { kind: "ready", methods: data.methods }
    : isError ? { kind: "unavailable", retry: () => void refetch() } : { kind: "loading" }, [data, isError, refetch]);
}
