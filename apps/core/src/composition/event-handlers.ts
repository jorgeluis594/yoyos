import { err } from "@shared/functional";
import { defineEventHandler } from "@core/src/composition/define-event-handler";
import { findProductNoticeNames, restoreCancelledOrderStock, restoreStockBulk } from "@core/src/features/products";
import { parseHeldMessagesDue, parseMessageAudioDue, parseMessageCreated, parseMessagePhotoDue } from "@core/src/features/chats/infrastructure/event-payloads";
// Never through chats/index: it reaches the event bus, which imports this file.
import { createMessagePhotoHandlers, createReleaseHeldMessagesHandler } from "@core/src/features/chats/chat-events";
import { createMessageAudioHandlers } from "@core/src/features/chats/audio-events";
import { bringMessageAudioPolicy, bringMessageAudioQueueId, bringMessagePhotoPolicy, bringMessagePhotoQueueId, messageAudioDeadLetterId, messagePhotoDeadLetterId, messagePhotoDeadLetterPolicy, releaseHeldMessagesPolicy,
  releaseHeldMessagesQueueId } from "@core/src/features/chats/application/message-photo-policy";
import { fetchAudio, fetchPhoto } from "@core/src/features/messaging-connection/photo-composition";
import { applyChatMessageDeadLetterId, applyChatMessageQueueId, chatMessageDeadLetterPolicy, chatMessagePolicy } from "@core/src/features/orders/application/chat-message-policy";
import { orders, publishStockEvent, createApplyChatMessageHandler, chatMessageDeadLetterHandler, matchReportedPaymentHandler, matchReceivedWalletPaymentHandler,
  findConfiguredUndecidedNotices, publishChatMessageProcessed, sellerOrderPorts, readConfiguredReplyState, recordConfiguredReplyLink, settleConfiguredNotice, publishApplicationEvent } from "@core/src/features/orders/composition";
import { locationsFor } from "@shared/countries/locations";
import { walletProviderLabel, type WalletProvider } from "@shared/wallet-providers";
import type { TakingCapabilities } from "@core/src/features/automatic-replies/application/taking/taking-capabilities";
import type { TakingPaymentMethod } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import { companyPaymentMethods } from "@core/src/features/companies/composition";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { chatPendingTtlMs, readLastPendingChange, takenOrders } from "@core/src/features/orders/composition";
import type { CompanyId as OrderCompanyId } from "@core/src/features/orders/domain/order";
import { createChatReplies, providerReplySender, createReplyReadingCapabilities, type ChatReplies, type ChatRepliesPorts } from "@core/src/features/automatic-replies/composition";
import type { OrderLinkActionId } from "@core/src/features/orders/domain/order-review";
import { advanceChatRepliesPolicy, advanceChatRepliesQueueId, giveUpOnChatPolicy, giveUpOnChatQueueId } from "@core/src/features/automatic-replies/application/policy";
import { parseBuyerReplyDue } from "@core/src/features/automatic-replies/infrastructure/event-payloads";
import { sendChatMessageNoticePolicy, sendChatMessageNoticeQueueId } from "@core/src/features/notifications/application/send-chat-message-notice-policy";
import { createSendChatMessageNoticeHandler, createSendTeamNoticeHandler, pushNoticeDependencies, teamNoticeDependencies } from "@core/src/features/notifications";
import { teamNoticeText } from "@core/src/features/orders/presentation/team-notice-texts";
import { indexProductPhotosPolicy } from "@core/src/features/products/application/index-product-photos";
import { createMainPlacesHandler } from "@core/src/features/branches/composition";
import { indexProductPhotosHandler } from "@core/src/features/products/composition";
import { tagProductPolicy } from "@core/src/features/products/application/tag-product";
import { tagProductHandler } from "@core/src/features/products/tagging-composition";
import { parseCompanyCreated } from "@core/src/features/companies/infrastructure/event-payloads";
import { parseProductAppearanceChanged, parseProductPhotosAdded } from "@core/src/features/products/infrastructure/event-payloads";
import { parseChatMessageProcessed, parseOrderCancelled, parsePaymentReported, parseTeamNoticeDue } from "@core/src/features/orders/infrastructure/event-payloads";
import { parseWalletPaymentReceived } from "@core/src/features/wallet-payments/infrastructure/event-payloads";
import { findOrderForUpdate, saveStockRestoration } from "@core/src/features/orders/infrastructure/order-repository";
import { importSocialAccountVideosQueueId, socialImportPolicy } from "@core/src/features/social-publications/application/social-import-policy";
import { parseSocialAccountImportRequested } from "@core/src/features/social-publications/infrastructure/event-payloads";
import { socialAccountEnv } from "@core/src/features/social-publications/infrastructure/social-account-env";
import { importSocialAccountVideosHandler, recordSocialAccountImportFailureHandler } from "@core/src/features/social-publications/import-composition";
import { createInvoicingEventHandlers } from "@core/src/composition/invoicing-event-handlers";
import { getCompanyId, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type {
  AnyEventSubscription, EventBusError, EventName, EventPublisher, EventSubscriber, EventSubscription, Unsubscribe,
} from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";

/** The restoration also serves the waiting orders it covers, inside its own transaction; its limits keep that bounded (initial values, adjustable). */
const restorationTransaction = { timeout: 5000, lockTimeoutMs: 2000, statementTimeoutMs: 2000 } as const;

/** Gives the cancelled order's units back in one stock write; a missing stock row or a failed statement is retried like any other restoration failure. */
async function restoreCancelledLines(warehouseId: Parameters<typeof restoreStockBulk>[0], lines: Parameters<typeof restoreStockBulk>[1], userId: Extract<Parameters<typeof restoreStockBulk>[2], { kind: "cancellation" }>["userId"]) {
  const restored = await restoreStockBulk(warehouseId, lines, { kind: "cancellation", userId });
  if (restored.success && restored.data === lines.length) return ok(null);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to restore stock" });
}

export { defineEventHandler };

/** Feature exports are added here when their first event is introduced. */
export const restoreCancelledStock = defineEventHandler<AppEvents, "order_cancelled">("order_cancelled",
  (payload) => withTenantIsolation(payload.companyId, () => restoreCancelledOrderStock(payload, {
    transaction: async (companyId, work) => {
      if (getCompanyId() !== companyId) throw new Error("Restoration company differs from context");
      try { return await withinTransaction(work, restorationTransaction); }
      catch (cause) {
        if (!isPersistenceFailure(cause)) throw cause;
        return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to commit stock restoration" });
      }
    },
    findOrderForUpdate, restoreStock: restoreCancelledLines, saveStockRestoration,
    publishStockIncreased: (event) => publishStockEvent("product_stock_increased", event),
  })), { id: "restore-cancelled-order-stock", parsePayload: parseOrderCancelled });
// The parser comes from event-payloads, not chats/index. The cycle orders/composition → chats → mobile-message-dispatch
// → event-bus → event-handlers is safe: the handler is wrapped lazily and nothing is evaluated while modules load.
// Orders of one chat run one at a time; a message that cannot be applied is released by its dead-letter handler.
/** The capabilities are built on first use, as the handlers, because of the cycle of `orders` with this module. */
let readingCapabilities: ReturnType<typeof createReplyReadingCapabilities> | undefined;
export const replyReadingCapabilities = () => readingCapabilities ??= createReplyReadingCapabilities(sellerOrderPorts());
let applyChatMessageHandler: ReturnType<typeof createApplyChatMessageHandler> | undefined;
export const applyChatMessage = defineEventHandler<AppEvents, "message_created">("message_created",
  (payload, metadata, context) => (applyChatMessageHandler ??= createApplyChatMessageHandler(replyReadingCapabilities()))(payload, metadata, context),
  { id: applyChatMessageQueueId, parsePayload: parseMessageCreated, policy: { ...chatMessagePolicy, deadLetter: {
    id: applyChatMessageDeadLetterId, handler: (payload, metadata, context) => chatMessageDeadLetterHandler(payload, metadata, context), policy: chatMessageDeadLetterPolicy } } });
let sendChatMessageNoticeHandler: ReturnType<typeof createSendChatMessageNoticeHandler> | undefined;
// The notice is secondary: no ordering key, so a provider outage never holds a chat back.
export const sendChatMessageNotice = defineEventHandler<AppEvents, "chat_message_processed">("chat_message_processed",
  (payload, metadata, context) => (sendChatMessageNoticeHandler ??= createSendChatMessageNoticeHandler(pushNoticeDependencies(), orders))(payload, metadata, context),
  { id: sendChatMessageNoticeQueueId, parsePayload: parseChatMessageProcessed, policy: sendChatMessageNoticePolicy });
let sendTeamNoticeHandler: ReturnType<typeof createSendTeamNoticeHandler> | undefined;
// Secondary as the notice of a message, and with its policy.
export const sendTeamNotice = defineEventHandler<AppEvents, "team_notice_due">("team_notice_due",
  (payload, metadata, context) => (sendTeamNoticeHandler ??= createSendTeamNoticeHandler(teamNoticeDependencies(),
    { findOrderNumbers: orders.findOrderNumbers, findProductNames: findProductNoticeNames, teamNoticeText }))(payload, metadata, context),
  { id: "send-team-notice", parsePayload: parseTeamNoticeDue, policy: sendChatMessageNoticePolicy });
export const indexProductPhotos = defineEventHandler<AppEvents, "product_photos_added">("product_photos_added",
  (payload, metadata, context) => indexProductPhotosHandler(payload, metadata, context),
  { id: "index-product-photos", parsePayload: parseProductPhotosAdded, policy: indexProductPhotosPolicy });
// Tagging is secondary and paid: no ordering key, and the latest save wins through the source hash, so jobs of one product may run in any order.
export const tagProductOnAppearanceChange = defineEventHandler<AppEvents, "product_appearance_changed">("product_appearance_changed",
  (payload, metadata, context) => tagProductHandler(payload, metadata, context),
  { id: "tag-product", parsePayload: parseProductAppearanceChanged, policy: tagProductPolicy });
// The queue id predates the branches: a job already queued under it still runs.
export const createMainPlaces = defineEventHandler<AppEvents, "company_created">("company_created",
  (payload, metadata, context) => createMainPlacesHandler(payload, metadata, context),
  { id: "create-main-warehouse", parsePayload: parseCompanyCreated });
// Imports of one store run one at a time; the dead letter records the failure and releases the store's key.
export const importSocialAccountVideos = defineEventHandler<AppEvents, "social_account_import_requested">("social_account_import_requested",
  (payload, metadata, context) => importSocialAccountVideosHandler(payload, metadata, context),
  { id: importSocialAccountVideosQueueId, parsePayload: parseSocialAccountImportRequested,
    policy: socialImportPolicy(socialAccountEnv.import, { handler: (payload, metadata, context) => recordSocialAccountImportFailureHandler(payload, metadata, context) }) });
/** Matching of reports and read payments: a missed run is recovered by the next report or read payment, so it retries briefly and gives up (initial values, adjustable). */
const matchingPolicy = { retries: 3, retryDelaySeconds: 5, exponentialBackoff: true, expireInSeconds: 30 } as const;
export const matchReportedPayment = defineEventHandler<AppEvents, "payment_reported">("payment_reported",
  (payload, metadata, context) => matchReportedPaymentHandler(payload, metadata, context),
  { id: "match-reported-payment", parsePayload: parsePaymentReported, policy: matchingPolicy });
export const matchReceivedWalletPayment = defineEventHandler<AppEvents, "wallet_payment_received">("wallet_payment_received",
  (payload, metadata, context) => matchReceivedWalletPaymentHandler(payload, metadata, context),
  { id: "match-received-wallet-payment", parsePayload: parseWalletPaymentReceived, policy: matchingPolicy });
export const { sendTaxSubmission, invoicingEventHandlers } = createInvoicingEventHandlers(() => orders, (name, payload) => publishApplicationEvent(name, payload));
/**
 * What an order taking is given of `orders`, delivery settings and payment methods. Built on use, as the handlers, because of the cycle of
 * `orders` with the event bus.
 */
export const takingCapabilities = (): TakingCapabilities => ({
  readTakenOrder: (orderId, access) => takenOrders.readTakenOrder(orderId, access),
  saveTakenDetails: (input, access) => takenOrders.saveTakenDetails(input, access),
  completeTakenOrder: (access) => takenOrders.completeTakenOrder(access),
  moveDispatchDay: (access, from, to) => takenOrders.moveDispatchDay(access, from, to),
  readOptionDispatch: (companyId, optionId) => deliverySettings.readOptionDispatch(companyId, optionId),
  offeredDelivery: async (companyId) => {
    const options = await deliverySettings.getCheckoutDeliveryOptions(companyId);
    if (!options.success) return options;
    const { settings, coverage, country } = options.data;
    return ok({ country: country ?? "", locations: locationsFor(country ?? ""), coverage, pickupPoint: settings.store.enabled ? settings.store.pickupPoint : null });
  },
  quoteForChat: (input) => deliverySettings.quoteForChat(input, {
    activeFreeDeliveries: (companyId) => orders.activeFreeDeliveries(companyId as string as OrderCompanyId),
    previewOrderTotal: orders.previewOrderTotal,
  }),
  activeFreeDeliveries: (companyId) => orders.activeFreeDeliveries(companyId as string as OrderCompanyId),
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
/**
 * What `automatic-replies` is given of `orders` and of the event bus, composed here so neither feature imports the other's composition.
 * The capabilities are read on each use, as the handlers above, because of the cycle of `orders` with this module.
 */
export const chatRepliesWith = (ports: ChatRepliesPorts): ChatReplies => createChatReplies({
  readReplyState: readConfiguredReplyState,
  settleNotice: settleConfiguredNotice,
  findUndecidedNotices: findConfiguredUndecidedNotices,
  recordReplyLink: ({ id, orderId }) => recordConfiguredReplyLink({ id: id as string as OrderLinkActionId, orderId }),
  publishNotice: publishChatMessageProcessed,
  taking: takingCapabilities(),
}, ports);
let chatReplies: ChatReplies | undefined;
const configuredChatReplies = () => chatReplies ??= chatRepliesWith({ sender: providerReplySender });
// One job at a time per chat writes and sends its reply; a job that ran out of retries gives the chat up and releases it.
export const advanceChatReplies = defineEventHandler<AppEvents, "buyer_reply_due">("buyer_reply_due",
  async (payload, _metadata, context) => {
    const replies = configuredChatReplies();
    const run = { signal: context.signal, attempt: context.attempt, lastAttempt: context.attempt > advanceChatRepliesPolicy.retries };
    const taking = await replies.advanceTaking(payload, run);
    if (!taking.success) return err({ code: taking.error.code, message: taking.error.message, retryable: true });
    // While an order is being taken, nothing else answers the chat.
    if (taking.data.inProgress) return ok(undefined);
    const advanced = await replies.advance(payload, run);
    return advanced.success ? ok(undefined) : err({ code: advanced.error.code, message: advanced.error.message, retryable: true });
  },
  { id: advanceChatRepliesQueueId, parsePayload: parseBuyerReplyDue, policy: { ...advanceChatRepliesPolicy, deadLetter: {
    id: giveUpOnChatQueueId, policy: giveUpOnChatPolicy, handler: async (payload) => {
      const given = await configuredChatReplies().giveUp(payload, "RETRIES_EXHAUSTED");
      return given.success ? ok(undefined) : err({ code: given.error.code, message: given.error.message, retryable: true });
    } } } });
export const eventHandlers: AnyEventSubscription<AppEvents>[] = [restoreCancelledStock, applyChatMessage, sendChatMessageNotice, sendTeamNotice, indexProductPhotos, tagProductOnAppearanceChange, matchReportedPayment, matchReceivedWalletPayment, importSocialAccountVideos, ...invoicingEventHandlers, createMainPlaces, advanceChatReplies];

/** Every handler, with the ones of chats that publish again: they are given the publisher because this file cannot import the event bus. */
export function eventHandlersWith(publisher: EventPublisher<AppEvents>): AnyEventSubscription<AppEvents>[] {
  const photos = createMessagePhotoHandlers(fetchPhoto, publisher);
  const audios = createMessageAudioHandlers(fetchAudio);
  return [
    ...eventHandlers,
    defineEventHandler<AppEvents, "message_photo_due">("message_photo_due", photos.handler, { id: bringMessagePhotoQueueId, parsePayload: parseMessagePhotoDue,
      policy: { ...bringMessagePhotoPolicy, deadLetter: { id: messagePhotoDeadLetterId, handler: photos.deadLetterHandler, policy: messagePhotoDeadLetterPolicy } } }),
    defineEventHandler<AppEvents, "message_audio_due">("message_audio_due", audios.handler, { id: bringMessageAudioQueueId, parsePayload: parseMessageAudioDue,
      policy: { ...bringMessageAudioPolicy, deadLetter: { id: messageAudioDeadLetterId, handler: audios.deadLetterHandler, policy: messagePhotoDeadLetterPolicy } } }),
    defineEventHandler<AppEvents, "held_messages_due">("held_messages_due", createReleaseHeldMessagesHandler(publisher),
      { id: releaseHeldMessagesQueueId, parsePayload: parseHeldMessagesDue, policy: releaseHeldMessagesPolicy }),
  ];
}

export function subscribeToEvent<Events extends object, Name extends EventName<Events>>(
  subscriber: EventSubscriber<Events>,
  definition: EventSubscription<Events, Name>,
) {
  return subscriber.subscribe(definition);
}

/** Registers each local worker once, including concurrent calls, with rollback on failure. */
export function bootstrapEventHandlers<Events extends object>(
  subscriber: EventSubscriber<Events>,
  definitions: readonly AnyEventSubscription<Events>[],
) {
  let bootstrapped: Promise<Result<Unsubscribe, EventBusError>> | undefined;
  const cleanups: Unsubscribe[] = [];
  const cleanup: Unsubscribe = async () => {
    const results = await Promise.all(cleanups.splice(0).map(unsubscribe => unsubscribe()));
    bootstrapped = undefined;
    return results.find(result => !result.success) ?? ok(undefined);
  };
  return async (): Promise<Result<Unsubscribe, EventBusError>> => {
    if (!bootstrapped) {
      bootstrapped = (async () => {
        for (const definition of definitions) {
          const registered = await subscribeToEvent(subscriber, definition);
          if (!registered.success) {
            await cleanup();
            return registered;
          }
          cleanups.push(registered.data);
        }
        return ok(cleanup);
      })();
    }
    const result = await bootstrapped;
    if (!result.success) bootstrapped = undefined;
    return result;
  };
}
