import { createCancellationOperations } from "@mobile/features/orders/application/cancel-order";
import * as SecureStore from "expo-secure-store";
import { createOrderOperations } from "@mobile/features/orders/application/order-operations";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import { createPendingOrderConfirmationStore } from "@mobile/features/orders/infrastructure/pending-order-confirmation";
import { createLoadOrderDetail } from "@mobile/features/orders/application/load-order-detail";
import { createPaymentMethodsLoader } from "@mobile/features/orders/application/load-payment-methods";
import { createPaymentMethodsApi } from "@mobile/features/orders/infrastructure/payment-methods-api";
import { paymentMethodsCache, bindPaymentMethodsMemory } from "@mobile/composition/payment-methods-session";
import { request } from "@mobile/composition/auth";

const api = createOrderApi(request);
export const orders = { ...createCancellationOperations({ cancel: api.cancel, readState: api.readCancellationState }), ...createOrderOperations(api, createPendingOrderConfirmationStore(SecureStore)),
  get: api.get, loadOrderDetail: createLoadOrderDetail(api), getPaymentMethods: api.getPaymentMethods, loadOrderCustomer: api.getOrderCustomer, findVariantPrices: api.findVariantPrices, editOrderItems: api.editOrderItems, loadOrderReview: api.loadOrderReview, confirmOrderReview: api.confirmOrderReview, undoMessage: api.undoMessage, recordLinkAction: api.recordLinkAction, ship: api.ship, deliver: api.deliver, registerPayment: api.registerPayment, voidPayment: api.voidPayment, receiptUrl: api.receiptUrl, getDispatchSender: api.getDispatchSender };

/** The company's method list for the screens that record money, kept in memory and on the phone. */
export const paymentMethods = createPaymentMethodsLoader({ api: createPaymentMethodsApi(request), cache: paymentMethodsCache });
bindPaymentMethodsMemory(() => paymentMethods.clear());
