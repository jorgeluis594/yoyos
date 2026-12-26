import { createCancellationOperations } from "@mobile/features/orders/application/cancel-order";
import { createOrderOperations } from "@mobile/features/orders/application/order-operations";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import { pendingOrderStore } from "@mobile/features/orders/composition-pending-sales";
import { createLoadOrderDetail } from "@mobile/features/orders/application/load-order-detail";
import { createPaymentMethodsLoader } from "@mobile/features/orders/application/load-payment-methods";
import { createPaymentMethodsApi } from "@mobile/features/orders/infrastructure/payment-methods-api";
import { paymentMethodsCache, bindPaymentMethodsMemory } from "@mobile/composition/payment-methods-session";
import { request } from "@mobile/composition/auth";

const api = createOrderApi(request);
export const orders = { ...createCancellationOperations({ cancel: api.cancel, readState: api.readCancellationState }), ...createOrderOperations(api, pendingOrderStore),
  get: api.get, loadOrderDetail: createLoadOrderDetail(api), getPaymentMethods: api.getPaymentMethods, loadOrderCustomer: api.getOrderCustomer, findVariantPrices: api.findVariantPrices, editOrderItems: api.editOrderItems, addOrderItem: api.addOrderItem, itemPhotos: api.itemPhotos, searchPickerCatalog: api.searchPickerCatalog, loadOrderReview: api.loadOrderReview, confirmOrderReview: api.confirmOrderReview, undoMessage: api.undoMessage, recordLinkAction: api.recordLinkAction, discountLimit: api.discountLimit, ship: api.ship, deliver: api.deliver, registerPayment: api.registerPayment, voidPayment: api.voidPayment, receiptUrl: api.receiptUrl, getDispatchSender: api.getDispatchSender };

/** The company's method list for the screens that record money, kept in memory and on the phone. */
export const paymentMethods = createPaymentMethodsLoader({ api: createPaymentMethodsApi(request), cache: paymentMethodsCache });
bindPaymentMethodsMemory(() => paymentMethods.clear());
