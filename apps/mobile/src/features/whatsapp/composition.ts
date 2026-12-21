import type { Result } from "@shared/result";
import type { Clock, GatewayConfigurationError, Session, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { linkAccount, unlinkAccount } from "@mobile/features/whatsapp/application/link-account";
import { createReceptionLifecycle } from "@mobile/features/whatsapp/application/reception-lifecycle";
import { createMessageChanges, withChangeNotifications } from "@mobile/features/whatsapp/application/message-changes";
import { drainInbox } from "@mobile/features/whatsapp/application/drain-inbox";
import { resolvePendingIdentities } from "@mobile/features/whatsapp/application/resolve-pending-identities";
import { createSyncWorker } from "@mobile/features/whatsapp/application/sync-messages";
import { releaseImage, viewImage } from "@mobile/features/whatsapp/application/view-image";
import type { CompanyId, UserId } from "@mobile/features/whatsapp/domain/ids";
import { createLocalSql, type SqlDatabase } from "@mobile/features/whatsapp/infrastructure/local-sql";
import { createMessageApi } from "@mobile/features/whatsapp/infrastructure/message-api";
import { createChatOrdersApi } from "@mobile/features/whatsapp/infrastructure/chat-orders-api";
import { createContactNamesApi } from "@mobile/features/whatsapp/infrastructure/contact-names-api";
import { loadChatOrders } from "@mobile/features/whatsapp/application/load-chat-orders";
import { refreshContactNames } from "@mobile/features/whatsapp/application/refresh-contact-names";
import { createMessageQuestionsApi } from "@mobile/features/whatsapp/infrastructure/message-questions-api";
import { createLinkQrApi } from "@mobile/features/whatsapp/infrastructure/link-qr-api";
import { shareLinkQrChanges } from "@mobile/features/whatsapp/application/share-link-qr";
import { createSqliteLinkStore } from "@mobile/features/whatsapp/infrastructure/sqlite-link-store";
import { createSqliteMessageStore } from "@mobile/features/whatsapp/infrastructure/sqlite-message-store";
import { uploadImage } from "@mobile/shared/infrastructure/image-api";
import type { TransportError } from "@mobile/shared/application/transport-error";

export type WhatsAppRuntimeDeps = Readonly<{
  database: SqlDatabase;
  request: (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;
  gateway: WhatsAppGateway;
  /** Yoyos session generation; changes on every sign-in and sign-out. */
  generation: () => number;
  newId: () => string;
  now: Clock;
  random: () => number;
  schedule: (ms: number, run: () => void) => () => void;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

export type SessionIdentity = Readonly<{ companyId: string; userId: string }>;

/** Wires the feature's use cases to concrete adapters. The identity of the signed-in user is supplied by presentation. */
export function createWhatsAppRuntime(deps: WhatsAppRuntimeDeps) {
  const sql = createLocalSql(deps.database);
  const changes = createMessageChanges();
  const store = withChangeNotifications(createSqliteMessageStore(sql), changes);
  const links = createSqliteLinkStore(sql, deps.newId);
  let identity: SessionIdentity | null = null;
  const session = (): Session | null => identity === null ? null : {
    companyId: identity.companyId as CompanyId, userId: identity.userId as UserId, generation: deps.generation(),
  };

  const sync = createSyncWorker({ store, api: createMessageApi(deps.request), images: deps.gateway, uploadImage: (uri, mimeType) => uploadImage(deps.request, uri, mimeType), session, now: deps.now, random: deps.random, schedule: deps.schedule, debug: deps.debug });
  const resolveIdentities = resolvePendingIdentities({ store, links, whatsapp: deps.gateway, now: deps.now, wakeSync: sync.wake });
  const drain = () => drainInbox({ inbox: deps.gateway, links, store, resolveIdentities, now: deps.now, wakeSync: sync.wake });
  const reception = createReceptionLifecycle({ whatsapp: deps.gateway, links, session, drain, resolveIdentities, now: deps.now, schedule: deps.schedule, sync, debug: deps.debug });
  // Lives as long as the runtime: the QR is shown in Yoyos web too, so it can be scanned from a computer.
  shareLinkQrChanges({ subscribe: reception.subscribe, share: createLinkQrApi(deps.request).share });

  return {
    store,
    changes,
    questions: createMessageQuestionsApi(deps.request),
    loadChatOrders: loadChatOrders({ api: createChatOrdersApi(deps.request), debug: deps.debug }),
    refreshContactNames: refreshContactNames({ api: createContactNamesApi(deps.request), store, session, now: deps.now, debug: deps.debug }),
    links,
    sync,
    reception,
    session,
    setIdentity(next: SessionIdentity | null) { identity = next; },
    linkAccount: linkAccount({ links, session, now: deps.now, startReception: reception.start }),
    unlinkAccount: unlinkAccount({ links, logout: reception.logout, now: deps.now }),
    viewImage: viewImage({ store, whatsapp: deps.gateway }),
    releaseImage: releaseImage({ whatsapp: deps.gateway }),
  } as const;
}

export type WhatsAppRuntime = ReturnType<typeof createWhatsAppRuntime>;
export type { GatewayConfigurationError };
