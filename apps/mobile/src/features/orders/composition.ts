import { createCancellationOperations } from "@mobile/features/orders/application/cancel-order";
import * as SecureStore from "expo-secure-store";
import { createOrderOperations } from "@mobile/features/orders/application/order-operations";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import { createPendingOrderConfirmationStore } from "@mobile/features/orders/infrastructure/pending-order-confirmation";
import { request } from "@mobile/composition/auth";

const api = createOrderApi(request);
export const orders = { ...createCancellationOperations({ cancel: api.cancel, readState: api.readCancellationState }), ...createOrderOperations(api, createPendingOrderConfirmationStore(SecureStore)),
  get: api.get, findVariantPrices: api.findVariantPrices, editOrderItems: api.editOrderItems, loadOrderReview: api.loadOrderReview, confirmOrderReview: api.confirmOrderReview, undoMessage: api.undoMessage, recordLinkAction: api.recordLinkAction, ship: api.ship, deliver: api.deliver, registerPayment: api.registerPayment, listWalletCandidates: api.listWalletCandidates, confirmWithWalletPayment: api.confirmWithWalletPayment, voidPayment: api.voidPayment, receiptUrl: api.receiptUrl, getDispatchSender: api.getDispatchSender };
