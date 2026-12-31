import type { Result } from "@shared/result";
import type { Clock, GatewayConfigurationError, OrderLinkGateway, Session, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { emptyInbox, linkAccount, unlinkAccount } from "@mobile/features/whatsapp/application/link-account";
import { createReceptionLifecycle } from "@mobile/features/whatsapp/application/reception-lifecycle";
import { createMessageChanges, withChangeNotifications } from "@mobile/features/whatsapp/application/message-changes";
import { createMessageSender } from "@mobile/features/whatsapp/application/send-message";
import { drainInbox } from "@mobile/features/whatsapp/application/drain-inbox";
import { resolvePendingIdentities } from "@mobile/features/whatsapp/application/resolve-pending-identities";
import { createSyncWorker } from "@mobile/features/whatsapp/application/sync-messages";
import { releaseImage, viewImage } from "@mobile/features/whatsapp/application/view-image";
import type { CompanyId, UserId } from "@mobile/features/whatsapp/domain/ids";
import { createLocalSql, type SqlDatabase } from "@mobile/features/whatsapp/infrastructure/local-sql";
import { createMessageApi } from "@mobile/features/whatsapp/infrastructure/message-api";
import { createChatOrdersApi } from "@mobile/features/whatsapp/infrastructure/chat-orders-api";
import { createChatPendingsApi } from "@mobile/features/whatsapp/infrastructure/chat-pendings-api";
import { loadChatPendings } from "@mobile/features/whatsapp/application/load-chat-pendings";
import { resolvePending } from "@mobile/features/whatsapp/application/resolve-pending";
import { afterFailedWrite, repeatWhileInDoubt } from "@mobile/features/orders/in-doubt-composition";
import { createContactNamesApi } from "@mobile/features/whatsapp/infrastructure/contact-names-api";
import { loadChatOrders } from "@mobile/features/whatsapp/application/load-chat-orders";
import { refreshContactNames } from "@mobile/features/whatsapp/application/refresh-contact-names";
import { createMessageQuestionsApi } from "@mobile/features/whatsapp/infrastructure/message-questions-api";
import { createChatRepliesApi } from "@mobile/features/whatsapp/infrastructure/chat-replies-api";
import { loadChatReplies } from "@mobile/features/whatsapp/application/load-chat-replies";
import { createLinkedNumberCheck } from "@mobile/features/whatsapp/application/check-linked-number";
import { createMessagingConnectionApi } from "@mobile/features/whatsapp/infrastructure/messaging-connection-api";
import { createLinkQrApi } from "@mobile/features/whatsapp/infrastructure/link-qr-api";
import { shareLinkQrChanges } from "@mobile/features/whatsapp/application/share-link-qr";
import { createSqliteLinkStore } from "@mobile/features/whatsapp/infrastructure/sqlite-link-store";
import { createSqliteMessageStore } from "@mobile/features/whatsapp/infrastructure/sqlite-message-store";
import { uploadImage } from "@mobile/shared/infrastructure/image-api";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { OrderReviewResponse } from "@shared/contracts/order-review";
import type { UndoOutcome } from "@mobile/features/orders/ui-composition";

/** What the review over the chat needs, supplied by the orders feature. */
export type OrderReviewOperations = Readonly<{
  /** The order and its review, or null when either could not be read. */
  loadOrderForReview(orderId: string): Promise<Readonly<{ order: OrderAggregateResponse; review: OrderReviewResponse }> | null>;
  undoMessage(orderId: string, messageId: string, onInDoubt: () => void): Promise<UndoOutcome>;
}>;

export type WhatsAppRuntimeDeps = Readonly<{
  database: SqlDatabase;
  request: (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;
  gateway: WhatsAppGateway;
  orders: OrderLinkGateway & OrderReviewOperations;
  /** Yoyos session generation; changes on every sign-in and sign-out. */
  generation: () => number;
  newId: () => string;
  now: Clock;
  random: () => number;
  schedule: (ms: number, run: () => void) => () => void;
  /** Calls `run` each time the app comes back to the foreground. Lives as long as the runtime. */
  onForeground: (run: () => void) => void;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

export type SessionIdentity = Readonly<{ companyId: string; userId: string }>;

/** Wires the feature's use cases to concrete adapters. The identity of the signed-in user is supplied by presentation. */
export function createWhatsAppRuntime(deps: WhatsAppRuntimeDeps) {
  const sql = createLocalSql(deps.database);
  const changes = createMessageChanges();
  const store = withChangeNotifications(createSqliteMessageStore(sql, deps.newId), changes);
  const links = createSqliteLinkStore(sql, deps.newId);
  let identity: SessionIdentity | null = null;
  let historyAllowed = false;
  let officialAllowed = false;
  const session = (): Session | null => identity === null ? null : {
    companyId: identity.companyId as CompanyId, userId: identity.userId as UserId, generation: deps.generation(),
  };

  const sync = createSyncWorker({ store, api: createMessageApi(deps.request), orderLinks: deps.orders, images: deps.gateway, whatsAppConnected: () => reception.status().connection === "connected", uploadImage: (uri, mimeType) => uploadImage(deps.request, uri, mimeType), session, historyAllowed: () => historyAllowed && identity !== null, now: deps.now, random: deps.random, schedule: deps.schedule, debug: deps.debug });
  const sender = createMessageSender({ store, links, orderLinks: deps.orders, whatsapp: deps.gateway, session, now: deps.now, wakeSync: sync.wake, debug: deps.debug });
  // Queued here, ahead of any send, and again after every stretch in the background.
  void sender.recoverInterrupted();
  deps.onForeground(() => { void sender.recoverInterrupted(); });
  /** The text of each chat's box, kept while the app lives and the same person is signed in. */
  const drafts = new Map<string, string>();
  const draftListeners = new Set<() => void>();
  const resolveIdentities = resolvePendingIdentities({ store, links, whatsapp: deps.gateway, now: deps.now, wakeSync: sync.wake });
  const drain = () => drainInbox({ inbox: deps.gateway, links, store, resolveIdentities, now: deps.now, wakeSync: sync.wake });
  const connectionApi = createMessagingConnectionApi(deps.request);
  // The check and the reception need each other: the reception reports connections and the check logs out through it.
  const reception = createReceptionLifecycle({ whatsapp: deps.gateway, links, session, drain, resolveIdentities, now: deps.now, schedule: deps.schedule, sync, debug: deps.debug, emptyInbox: () => emptyInbox(deps.gateway), checkNumber: (connected) => { void numberCheck.run(connected); } });
  const numberCheck = createLinkedNumberCheck({
    links, api: connectionApi, session, officialAllowed: () => officialAllowed, logout: reception.logout, inbox: deps.gateway, drain,
    halted: reception.halted, resumeDraining: reception.requestDrain, wakeSync: sync.wake, now: deps.now, debug: deps.debug,
  });
  // Linking always restarts reception: one started during an unlink still listens for the link that ended.
  const startLink = linkAccount({ links, session, now: deps.now, startReception: () => { reception.stop(); return reception.start(); } });
  // Lives as long as the runtime: the QR is shown in Yoyos web too, so it can be scanned from a computer.
  shareLinkQrChanges({ subscribe: reception.subscribe, share: createLinkQrApi(deps.request).share });

  const pendingsApi = createChatPendingsApi(deps.request);

  return {
    store,
    changes,
    questions: createMessageQuestionsApi(deps.request),
    loadChatOrders: loadChatOrders({ api: createChatOrdersApi(deps.request), debug: deps.debug }),
    loadChatPendings: loadChatPendings({ api: pendingsApi, debug: deps.debug }),
    loadChatReplies: loadChatReplies({ api: createChatRepliesApi(deps.request), debug: deps.debug }),
    resolvePending: resolvePending({ api: pendingsApi, repeat: repeatWhileInDoubt, afterFailure: afterFailedWrite }),
    refreshContactNames: refreshContactNames({ api: createContactNamesApi(deps.request), store, session, now: deps.now, debug: deps.debug }),
    links,
    sync,
    reception,
    session,
    setIdentity(next: SessionIdentity | null) {
      identity = next;
      if (next === null) {
        drafts.clear();
        historyAllowed = false;
        officialAllowed = false;
        numberCheck.clearRejection();
      }
    },
    /** Whether the company's access lists the history feature. Allowing it wakes the sync, without touching reception. */
    setHistoryAllowed(allowed: boolean) {
      const wasAllowed = historyAllowed;
      historyAllowed = allowed;
      if (allowed && !wasAllowed) sync.wake();
    },
    /** Whether the company's access lists the official connection: it decides what a failed number check does. */
    setOfficialAllowed(allowed: boolean) { officialAllowed = allowed; },
    numberCheck,
    readNumberConnection: () => connectionApi.read(),
    drafts: {
      get: (chatId: string) => drafts.get(chatId) ?? "",
      set: (chatId: string, text: string) => {
        drafts.set(chatId, text);
        for (const listener of [...draftListeners]) listener();
      },
      /** Only the box on screen redraws while the seller types. */
      subscribe: (listener: () => void) => {
        draftListeners.add(listener);
        return () => { draftListeners.delete(listener); };
      },
    },
    supportsSending: () => deps.gateway.supportsSending(),
    sendText: sender.sendText,
    retryMessage: sender.retryMessage,
    sendOrderLink: sender.sendOrderLink,
    loadOrderForReview: (orderId: string) => deps.orders.loadOrderForReview(orderId),
    undoOrderMessage: (orderId: string, messageId: string, onInDoubt: () => void) => deps.orders.undoMessage(orderId, messageId, onInDoubt),
    linkAccount: () => { numberCheck.clearRejection(); return startLink(); },
    unlinkAccount: unlinkAccount({ links, logout: reception.logout, inbox: deps.gateway, drain, now: deps.now }),
    viewImage: viewImage({ store, whatsapp: deps.gateway }),
    releaseImage: releaseImage({ whatsapp: deps.gateway }),
  } as const;
}

export type WhatsAppRuntime = ReturnType<typeof createWhatsAppRuntime>;
export type { GatewayConfigurationError };
