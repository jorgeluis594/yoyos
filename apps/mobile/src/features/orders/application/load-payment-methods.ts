import type { AppError, Result } from "@shared/result";
import type { ChoosablePaymentMethod, PaymentChoiceState } from "@mobile/features/orders/domain/payment-method-choice";

/** A refresh younger than this is not repeated when another screen opens. Initial value, adjustable. */
export const paymentMethodsRefreshWindowMs = 60_000;

type Dependencies = Readonly<{
  api: Readonly<{ list: () => Promise<Result<readonly ChoosablePaymentMethod[], AppError>> }>;
  cache: Readonly<{ read: (companyId: string) => Promise<readonly ChoosablePaymentMethod[] | null>;
    save: (companyId: string, methods: readonly ChoosablePaymentMethod[]) => Promise<void>; clear: (companyId: string) => Promise<void> }>;
  now?: () => number;
}>;
type Memory = { methods: readonly ChoosablePaymentMethod[]; source: "server" | "cache"; refreshedAt: number | null };

/**
 * The company's method list for the screens that record money. The last list stays in memory for the session and is
 * shown at once; the phone's copy is the second source. One refresh per screen mount, skipped within a minute of a
 * successful one; `retry` always refreshes. A failed refresh keeps what is shown.
 */
export function createPaymentMethodsLoader({ api, cache, now = Date.now }: Dependencies) {
  const memory = new Map<string, Memory>();
  const known = new Set<string>();
  return {
    open(companyId: string, emit: (state: PaymentChoiceState) => void): Readonly<{ retry: () => void; close: () => void }> {
      known.add(companyId);
      let closed = false;
      let shown: PaymentChoiceState = { kind: "loading" };
      const show = (state: PaymentChoiceState) => { if (!closed) { shown = state; emit(state); } };
      const refresh = async () => {
        const result = await api.list();
        if (closed) return;
        if (result.success) {
          memory.set(companyId, { methods: result.data, source: "server", refreshedAt: now() });
          await cache.save(companyId, result.data);
          show({ kind: "loaded", methods: result.data, source: "server" });
        } else if (shown.kind !== "loaded") show({ kind: "unavailable" });
      };
      const start = async () => {
        const held = memory.get(companyId);
        if (held) show({ kind: "loaded", methods: held.methods, source: held.source });
        else {
          show({ kind: "loading" });
          const copy = await cache.read(companyId);
          if (closed) return;
          if (copy) { memory.set(companyId, { methods: copy, source: "cache", refreshedAt: null }); show({ kind: "loaded", methods: copy, source: "cache" }); }
        }
        const refreshedAt = memory.get(companyId)?.refreshedAt ?? null;
        if (refreshedAt === null || now() - refreshedAt >= paymentMethodsRefreshWindowMs) await refresh();
      };
      void start();
      return {
        retry: () => { if (shown.kind === "unavailable") show({ kind: "loading" }); void refresh(); },
        close: () => { closed = true; },
      };
    },
    /** Sign-out: nothing of any company this session touched stays in memory or on the phone. */
    clear: async (extraCompanyIds: readonly string[] = []): Promise<void> => {
      const companies = new Set([...known, ...extraCompanyIds, ...memory.keys()]);
      memory.clear(); known.clear();
      await Promise.allSettled([...companies].map(companyId => cache.clear(companyId)));
    },
  };
}
export type PaymentMethodsLoader = ReturnType<typeof createPaymentMethodsLoader>;
