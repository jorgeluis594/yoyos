import { err, ok } from "@shared/functional";
import type { OrderLinkMessage } from "@mobile/features/whatsapp/domain/order-link";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { OrderReviewOperations } from "@mobile/features/whatsapp/composition";
import type { OrderLinkGateway } from "@mobile/features/whatsapp/application/ports";

export const orderId = "11111111-1111-4111-8111-111111111111";

export const readyLink = (url = "https://kira.yoyos.lat/o/1", reviewDue = false): OrderLinkMessage =>
  ({ kind: "ready", number: 1042, url, text: `Tu pedido #1042: ${url}`, reviewDue });

/** The orders feature as the chat sees it. `current` is what core answers; `reachable` false loses every request. */
export function fakeOrders() {
  const state = {
    current: readyLink() as OrderLinkMessage, reachable: true, reads: 0,
    /** What core answers to a taken link instead of accepting it. */
    refusal: null as TransportError | null,
  };
  const recorded: string[] = [];
  const offline = () => err({ code: "NETWORK_ERROR" as const, message: "offline" });
  const orders: OrderLinkGateway & OrderReviewOperations = {
    loadLinkMessage: async () => { state.reads += 1; return state.reachable ? ok(state.current) : offline(); },
    recordTakenLink: async (_orderId, input) => {
      if (!state.reachable) return offline();
      if (state.refusal) return err(state.refusal);
      recorded.push(input.id);
      return ok(undefined);
    },
    loadOrderForReview: async () => null,
    undoMessage: async () => ({ kind: "failed" }),
  };
  return { orders, state, recorded };
}
