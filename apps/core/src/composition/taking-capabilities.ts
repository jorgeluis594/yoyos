import { ok } from "@shared/functional";
import { walletProviderLabel, type WalletProvider } from "@shared/wallet-providers";
import type { TakingPaymentMethod } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { TakingCapabilities } from "@core/src/features/automatic-replies/application/taking/taking-capabilities";
import { companyPaymentMethods } from "@core/src/features/companies/composition";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { chatPendingTtlMs, orders, readLastPendingChange, takenOrders } from "@core/src/features/orders/composition";
import type { CompanyId } from "@core/src/features/orders/domain/order";

/**
 * What an order taking is given of `orders`, delivery settings and payment methods. Built on use, as the handlers, because of the cycle of
 * `orders` with the event bus.
 */
export const takingCapabilities = (): TakingCapabilities => ({
  readTakenOrder: (orderId, access) => takenOrders.readTakenOrder(orderId, access),
  saveTakenDetails: (input, access) => takenOrders.saveTakenDetails(input, access),
  completeTakenOrder: (access) => takenOrders.completeTakenOrder(access),
  offeredDelivery: async (companyId) => {
    const options = await deliverySettings.getCheckoutDeliveryOptions(companyId);
    if (!options.success) return options;
    const { settings, coverage, country } = options.data;
    return ok({ country: country ?? "", coverage, pickupPoint: settings.store.enabled ? settings.store.pickupPoint : null });
  },
  quoteForChat: (input) => deliverySettings.quoteForChat(input, {
    activeFreeDeliveries: (companyId) => orders.activeFreeDeliveries(companyId as string as CompanyId),
    previewOrderTotal: orders.previewOrderTotal,
  }),
  activeFreeDeliveries: (companyId) => orders.activeFreeDeliveries(companyId as string as CompanyId),
  previewOrderTotal: (order, rate) => orders.previewOrderTotal(order, rate),
  paymentMethods: async (companyId) => {
    const methods = await companyPaymentMethods.offeredToBuyers(companyId);
    if (!methods.success) return methods;
    return ok(methods.data.flatMap((method): TakingPaymentMethod[] => {
      if (method.method === "bank_transfer") {
        return [{ kind: "transfer", bank: method.bank, holder: method.holder, accountNumber: method.accountNumber, cci: method.cci ?? null }];
      }
      // A wallet without a phone is paid by its QR, which a message cannot carry.
      return method.phone ? [{ kind: "wallet", provider: walletProviderLabel(method.provider as WalletProvider), holder: method.holder, phone: method.phone }] : [];
    }));
  },
  lastPendingChangeAt: (chatId) => readLastPendingChange(chatId, new Date(Date.now() - chatPendingTtlMs())),
  pendingTtlMs: chatPendingTtlMs(),
});
