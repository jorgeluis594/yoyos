import { useCallback, useEffect, useRef, useState } from "react";
import { paymentMethods } from "@mobile/features/orders/composition";
import type { PaymentChoiceState } from "@mobile/features/orders/domain/payment-method-choice";

export type PaymentMethodChoices = Readonly<{ state: PaymentChoiceState; retry: () => void }>;

/** The company's method list for this screen: shown at once when the phone has one, refreshed once per mount. */
export function usePaymentMethods(companyId: string): PaymentMethodChoices {
  const [state, setState] = useState<PaymentChoiceState>({ kind: "loading" });
  const handle = useRef<{ retry: () => void } | null>(null);
  useEffect(() => {
    if (!companyId) return;
    const opened = paymentMethods.open(companyId, setState);
    handle.current = opened;
    return () => { opened.close(); handle.current = null; };
  }, [companyId]);
  const retry = useCallback(() => handle.current?.retry(), []);
  return { state, retry };
}
