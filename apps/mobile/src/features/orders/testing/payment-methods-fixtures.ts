import { ok } from "@shared/functional";
import type { ChoosablePaymentMethod, PaymentChoiceState } from "@mobile/features/orders/domain/payment-method-choice";

const id = (n: number) => `00000000-0000-4000-8000-${String(n + 500).padStart(12, "0")}`;
export const walletMethod = (n: number, name: string, walletProvider: "yape" | "plin" | null = "yape", visibleToBuyers = true): ChoosablePaymentMethod =>
  ({ id: id(n), name, kind: "digital_wallet", visibleToBuyers, walletProvider });
export const transferMethod = (n: number, name: string, visibleToBuyers = true): ChoosablePaymentMethod =>
  ({ id: id(n), name, kind: "bank_transfer", visibleToBuyers, walletProvider: null });
export const cashMethod = (n: number, name = "Efectivo"): ChoosablePaymentMethod => ({ id: id(n), name, kind: "cash", visibleToBuyers: false, walletProvider: null });

/** What the screens read from `usePaymentMethods` in tests; a test sets `state` (a known-empty list by default, so the catalog applies as before the list existed). */
export const paymentChoices: { state: PaymentChoiceState; retry: jest.Mock } = {
  state: { kind: "loaded", methods: [], source: "cache" },
  retry: jest.fn(),
};
export const resetPaymentChoices = (state: PaymentChoiceState = { kind: "loaded", methods: [], source: "cache" }) => { paymentChoices.state = state; paymentChoices.retry.mockReset(); };
export const loadedChoices = (methods: readonly ChoosablePaymentMethod[]): PaymentChoiceState => ({ kind: "loaded", methods, source: "server" });
export const usePaymentMethodsMock = () => ({ usePaymentMethods: () => paymentChoices });

/** `orders.loadOrderDetail` built from a test's `loadOrderAggregate`; names stay unread unless the test gives them. */
/** The names `loadOrderDetail` answers with in a test; null is a names read that failed. */
export const paymentNames: { current: unknown } = { current: null };
export const detailOf = (orders: object) =>
  async (...args: unknown[]) => {
    const loadAggregate = (orders as { loadOrderAggregate: (...args: unknown[]) => Promise<{ success: boolean; data?: unknown; error?: unknown }> }).loadOrderAggregate;
    const result = await loadAggregate(...args);
    return result.success ? ok({ order: result.data, names: paymentNames.current }) : result;
  };
