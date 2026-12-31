import { randomUUID } from "node:crypto";
import { err } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { isFeatureOn, messagingConnectionFeature } from "@core/src/features/business-features/composition";
import { getCompanyId, requireNoActiveTransaction, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { connectMessagingNumber, type ConnectMessagingNumberInput } from "@core/src/features/messaging-connection/application/connect-messaging-number";
import { readMessagingConnection } from "@core/src/features/messaging-connection/application/read-messaging-connection";
import { disconnectMessagingNumber } from "@core/src/features/messaging-connection/application/disconnect-messaging-number";
import { cutMessagingConnection as cutConnection, type ConnectionCut } from "@core/src/features/messaging-connection/application/cut-messaging-connection";
import type { ConnectionAccess, ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";
import type { MessagingConnectionId } from "@core/src/features/messaging-connection/domain/messaging-connection";
import * as repository from "@core/src/features/messaging-connection/infrastructure/messaging-connection-repository";
import { messagingConnectionEnv } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-env";
import { sealAccess } from "@core/src/features/messaging-connection/infrastructure/access-seal";
import { readMetaEnv } from "@core/src/features/messaging-connection/infrastructure/meta/meta-env";
import { configuredMessagingProvider } from "@core/src/features/messaging-connection/infrastructure/meta/meta-messaging-provider";
import { addressChallengeOf, noticesOf, signatureRefusalOf } from "@core/src/features/messaging-connection/infrastructure/meta/notices";

// Read once at startup.
const metaEnv = readMetaEnv(process.env);
const { tokenKey } = messagingConnectionEnv;
const provider = configuredMessagingProvider(metaEnv);

/** A database failure while opening, timing out or committing the transaction becomes PERSISTENCE_UNAVAILABLE. */
async function transaction<T, E extends AppError>(companyId: CompanyId, work: () => Promise<Result<T, E>>): Promise<Result<T, E | PersistenceError>> {
  if (getCompanyId() !== companyId) throw new Error("Connection company differs from tenant context");
  try {
    return await withinTransaction(work);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The transaction could not be completed.", stage: "transaction" });
  }
}

const connectionLog: ConnectionLog = (level, event, fields) => log[level]({ event, ...fields }, event);

/** What the signup window needs in the browser, or `null` when anything needed to connect is missing. Never a secret. */
const signup = metaEnv.appId === null || metaEnv.signupConfigurationId === null || metaEnv.appSecret === null || tokenKey === null
  ? null
  : { appId: metaEnv.appId, configurationId: metaEnv.signupConfigurationId, apiVersion: metaEnv.apiVersion };

/** The business's official messaging connection: the administrator connects, reads and disconnects it. */
export const messagingConnection = {
  signup,
  read: (access: ConnectionAccess) =>
    withTenantIsolation(access.companyId, () => readMessagingConnection(access, { findConnectionView: repository.findConnectionView, log: connectionLog })),
  connect: (input: ConnectMessagingNumberInput, access: ConnectionAccess) => {
    requireNoActiveTransaction();
    return withTenantIsolation(access.companyId, () => connectMessagingNumber(input, access, {
      ...provider,
      clock: () => new Date(),
      newId: () => randomUUID() as MessagingConnectionId,
      sealAccess: (granted) => sealAccess(granted, tokenKey),
      transaction,
      saveConnection: repository.saveConnection,
      log: connectionLog,
    }));
  },
  disconnect: (access: ConnectionAccess) => {
    requireNoActiveTransaction();
    return withTenantIsolation(access.companyId, () => disconnectMessagingNumber(access, { transaction, deleteConnected: repository.deleteConnected, log: connectionLog }));
  },
};

/** The provider's notices: proves who sent one and reads its cuts. */
export const messagingNotices = {
  addressChallenge: (query: Readonly<Record<string, unknown>>) => addressChallengeOf(query, metaEnv.noticeVerifyToken),
  signatureRefusal: (body: Buffer, signature: string | undefined) => signatureRefusalOf(body, signature, metaEnv.appSecret),
  read: (body: Buffer) => noticesOf(body, metaEnv.appId),
};

/** Applies a proven cut to every company connected with the account, each under its own isolation. */
export const cutMessagingConnection = (cut: ConnectionCut) => cutConnection(cut, {
  findHolders: repository.findHolders,
  isFeatureOn: (companyId) => isFeatureOn(companyId, messagingConnectionFeature),
  markCut: (holder, cutAt) => withTenantIsolation(holder.companyId, () => repository.markCut(holder.connectionId, cutAt)),
  log: connectionLog,
});
