import { recordProviderStatus } from "@core/src/composition/provider-statuses";
import { registerProviderMessages } from "@core/src/features/chats";
import { findFeatureSwitchedOnAt, isFeatureOn, messagingConnectionFeature, whatsappHistoryFeature } from "@core/src/features/business-features/composition";
import { receiveProviderNotice } from "@core/src/features/messaging-connection/application/receive-provider-notice";
import { markSyncAnswered } from "@core/src/features/messaging-connection/composition";
import type { ProviderDelivery } from "@core/src/features/messaging-connection/domain/provider-delivery";
import { findNumberHolding } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-repository";
import { readMetaEnv } from "@core/src/features/messaging-connection/infrastructure/meta/meta-env";
import { addressChallengeOf, noticesOf, signatureRefusalOf } from "@core/src/features/messaging-connection/infrastructure/meta/notices";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

// Read once at startup.
const metaEnv = readMetaEnv(process.env);

/** The provider's notices: proves who sent one and reads it. */
export const messagingNotices = {
  addressChallenge: (query: Readonly<Record<string, unknown>>) => addressChallengeOf(query, metaEnv.noticeVerifyToken),
  signatureRefusal: (body: Buffer, signature: string | undefined) => signatureRefusalOf(body, signature, metaEnv.appSecret),
  read: (body: Buffer) => noticesOf(body, metaEnv.appId),
};

/**
 * Stores the messages of a proven notice. This file is apart from `composition.ts`: reading and storing messages reach chats,
 * whose events have handlers that use that file, so joining both there would close an import cycle.
 */
export const receiveNotice = (delivery: ProviderDelivery) => receiveProviderNotice(delivery, {
  findNumberHolding,
  isFeatureOn: (companyId) => isFeatureOn(companyId, messagingConnectionFeature),
  findHistoryAcceptedAt: (companyId) => findFeatureSwitchedOnAt(companyId, whatsappHistoryFeature),
  registerProviderMessages,
  markSyncAnswered,
  recordMessageStatus: recordProviderStatus,
  withTenant: withTenantIsolation,
  log: (level, event, fields) => log[level]({ event, ...fields }, event),
  now: () => new Date(),
});
