import { useEffect, useRef, useState } from "react";
import * as Crypto from "expo-crypto";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { orders } from "@mobile/features/orders/composition";
import { pendingAdditionStore } from "@mobile/features/orders/composition-pending-sales";
import { isLostAnswer, repeatWhileInDoubt } from "@mobile/features/orders/application/in-doubt";
import { afterFailedAddition, isUnresolved, startAddition, type Addition, type AdditionAttempt } from "@mobile/features/orders/domain/addition-attempt";
import { isOnline } from "@mobile/shared/infrastructure/is-online";

type Handlers = Readonly<{
  onSaved: (order: OrderAggregateResponse, addition: Addition) => void;
  /** The order stopped accepting products meanwhile. */
  onLocked: () => void;
}>;

/**
 * The addition of one order detail: the sheet, and the attempt that outlives it. An unconfirmed attempt is kept on the phone,
 * so leaving the detail or closing the app cannot lead to a second id.
 */
export function useOrderAddition(companyId: string, orderId: string, handlers: Handlers) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [attempt, setAttempt] = useState<AdditionAttempt | null>(null);
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(new Set());
  const [restored, setRestored] = useState(false);
  // The press marks the attempt before any `await`, so a second tap does nothing.
  const busy = useRef(false);
  const current = useRef(handlers);
  useEffect(() => { current.current = handlers; });

  useEffect(() => {
    if (!companyId) return;
    let mounted = true;
    void pendingAdditionStore.read(companyId, orderId).then(stored => {
      if (!mounted) return;
      if (stored.success && stored.data) setAttempt({ kind: "in_doubt", addition: stored.data, verifying: false });
      setRestored(true);
    });
    return () => { mounted = false; };
  }, [companyId, orderId]);

  async function send(addition: Addition, wasInDoubt: boolean) {
    const { additionId, variantId, quantity } = addition;
    let doubted = wasInDoubt;
    const result = await repeatWhileInDoubt(async () => {
      const answer = await orders.addOrderItem(orderId, { additionId, variantId, quantity });
      if (!answer.success && isLostAnswer(answer.error.code)) doubted = true;
      return answer;
    }, { onInDoubt: () => setAttempt({ kind: "in_doubt", addition, verifying: true }) });
    if (result.success) {
      await pendingAdditionStore.clear(companyId, orderId);
      setAttempt(null); setSheetOpen(false);
      current.current.onSaved(result.data.order, addition);
      return;
    }
    const { code } = result.error;
    const next = afterFailedAddition(addition, code, doubted);
    if (next.kind === "choosing") {
      await pendingAdditionStore.clear(companyId, orderId);
      if (code === "VARIANT_NOT_FOUND") setUnavailable(previous => new Set(previous).add(variantId));
      if (code === "DELIVERY_LOCKED" || code === "ORDER_CANCELLED") { setAttempt(null); setSheetOpen(false); current.current.onLocked(); return; }
    }
    setAttempt(next);
  }

  return {
    sheetOpen, attempt, unavailable,
    /** A new id cannot exist while the doubt of another lasts, nor before the phone says whether there is one. */
    blocked: !restored || isUnresolved(attempt),
    open() {
      if (!restored || isUnresolved(attempt)) return;
      setAttempt(startAddition(Crypto.randomUUID())); setUnavailable(new Set()); setSheetOpen(true);
    },
    close() {
      setSheetOpen(false);
      setAttempt(previous => isUnresolved(previous) ? previous : null);
    },
    async add(variantId: string, quantity: number, label: string) {
      if (busy.current || attempt?.kind !== "choosing") return;
      busy.current = true;
      const addition = { additionId: attempt.additionId, variantId, quantity, label };
      setAttempt({ kind: "saving", addition });
      try {
        const sendable = await isOnline() && (await pendingAdditionStore.save(companyId, orderId, addition)).success;
        if (sendable) await send(addition, false);
        else {
          // Nothing left the phone. An older unconfirmed addition, if that is what stopped it, is the one to check.
          const stored = await pendingAdditionStore.read(companyId, orderId);
          setAttempt(stored.success && stored.data && stored.data.additionId !== addition.additionId ? { kind: "in_doubt", addition: stored.data, verifying: false }
            : { kind: "choosing", additionId: addition.additionId, failure: { kind: "not_sent" } });
        }
      } finally { busy.current = false; }
    },
    /** **Comprobar de nuevo**: the same request with the same id. */
    async check() {
      if (busy.current || attempt?.kind !== "in_doubt" || attempt.verifying) return;
      busy.current = true;
      setAttempt({ ...attempt, verifying: true });
      try { await send(attempt.addition, true); }
      finally { busy.current = false; }
    },
  };
}
export type OrderAddition = ReturnType<typeof useOrderAddition>;
