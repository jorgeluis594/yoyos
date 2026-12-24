/** What sending an order's link from a chat needs from the orders feature. The chat screen imports only the review modal. */
import { undoMessage } from "@mobile/features/orders/presentation/order-review-actions";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import { request } from "@mobile/composition/auth";

const api = createOrderApi(request);

export const orderLinks = {
  loadLinkMessage: api.loadLinkMessage,
  recordTakenLink: api.recordTakenLink,
  /** The order and its review are one read: either failing fails it. */
  async loadOrderForReview(orderId: string) {
    const [order, review] = await Promise.all([api.getAggregate(orderId), api.loadOrderReview(orderId)]);
    return order.success && review.success ? { order: order.data, review: review.data } : null;
  },
  undoMessage,
};
