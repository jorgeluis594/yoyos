import type { CompanyId } from "@shared/identity";
import { err, ok } from "@shared/functional";
import {
  changeReplySettings, getReplySettings, type ChangeReplySettingsInput, type ReplySettingsAccess, type ReplySettingsDependencies,
} from "@core/src/features/automatic-replies/application/reply-settings";
import type { ReplySender } from "@core/src/features/automatic-replies/application/reply-sender";
import { notConnectedReplySender } from "@core/src/features/automatic-replies/infrastructure/not-connected-reply-sender";
import { findReplySettings, saveReplyPause, saveReplySwitch, wakeReplyTurns } from "@core/src/features/automatic-replies/infrastructure/settings-repository";
import { catalogStorefront } from "@core/src/features/catalog";
import type { CompanyId as CatalogCompanyId } from "@core/src/features/catalog/application/catalog-settings";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { automaticRepliesFeature, findFeatureSwitchedOnAt } from "@core/src/features/business-features/composition";
import { hasMessageBetween } from "@core/src/features/chats/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { findChatReplies } from "@core/src/features/automatic-replies/application/find-chat-replies";
import { openReplyReading } from "@core/src/features/automatic-replies/application/open-reply-reading";
import "@core/src/features/automatic-replies/application/events";
import { findReplies } from "@core/src/features/automatic-replies/infrastructure/reply-reads";
import { findSentReplies } from "@core/src/features/automatic-replies/infrastructure/sent-reply-repository";
import { recordTurn } from "@core/src/features/automatic-replies/infrastructure/turn-repository";
import type { ReplyCapabilities } from "@core/src/features/orders/application/reply-capabilities";
import type { CompanyId as OrderCompanyId } from "@core/src/features/orders/domain/order";

/** Each task of the feature adds its own exports here. */
export { notConnectedReplySender } from "@core/src/features/automatic-replies/infrastructure/not-connected-reply-sender";
export { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";
export { planReply, noticeWithoutReply } from "@core/src/features/automatic-replies/domain/plan-reply";
export { fixedReplyText } from "@core/src/features/automatic-replies/presentation/reply-texts";
export { composeReplyText } from "@core/src/features/automatic-replies/application/write-reply";
export { replyWriterFromEnv } from "@core/src/features/automatic-replies/infrastructure/writer/create-writer";

/** What `orders` is given to read a message with automatic replies and leave its turn. */
export const replyReadingCapabilities: ReplyCapabilities = {
  openReplyReading: (message) => openReplyReading({ ...message, companyId: getCompanyId() as OrderCompanyId }, {
    findSettings: findReplySettings,
    findFeatureSwitchedOnAt: (companyId) => findFeatureSwitchedOnAt(companyId, automaticRepliesFeature),
    findSentReplies,
    hasMessageBetween,
  }),
  recordTurn,
};

async function findStoreSubdomain(companyId: CompanyId) {
  const storefront = await catalogStorefront.describe(companyId as string as CatalogCompanyId);
  if (!storefront.success) return err(storefront.error);
  return ok(storefront.data.catalog.kind === "hidden_without_link" ? null : storefront.data.catalog.subdomain);
}

const dependencies = (companyId: CompanyId, connectionState: ReplySender["connectionState"]): ReplySettingsDependencies => ({
  findSettings: () => findReplySettings(companyId),
  saveSwitch: (switchedOnAt) => saveReplySwitch(companyId, switchedOnAt),
  savePause: (minutes) => saveReplyPause(companyId, minutes),
  connectionState,
  findStoreSubdomain: () => findStoreSubdomain(companyId),
  wakeTurns: (at) => wakeReplyTurns(companyId, at),
  clock: () => new Date(),
});

/** Both calls need the company context (withTenantIsolation). */
export function createReplySettings(sender: Pick<ReplySender, "connectionState">) {
  return {
    get: (access: ReplySettingsAccess) => getReplySettings(access, dependencies(access.companyId, sender.connectionState)),
    change: async (input: ChangeReplySettingsInput, access: ReplySettingsAccess) => {
      const result = await withinTransaction(() => changeReplySettings(input, access, dependencies(access.companyId, sender.connectionState)));
      if (result.success) log.info({ event: "automatic_replies_setting_changed", companyId: access.companyId, userId: access.userId,
        change: input.kind, on: result.data.on, pauseMinutes: result.data.pauseMinutes }, "automatic_replies_setting_changed");
      else log.debug({ event: "automatic_replies_setting_refused", companyId: access.companyId, userId: access.userId,
        errorCode: result.error.code }, "automatic_replies_setting_refused");
      return result;
    },
  };
}

export type ReplySettingsOperations = ReturnType<typeof createReplySettings>;

export const replySettings: ReplySettingsOperations = createReplySettings(notConnectedReplySender);

export { findAskedByYoyos } from "@core/src/features/automatic-replies/infrastructure/reply-reads";
export const automaticReplies = {
  findChatReplies: (messageIds: readonly ChatMessageId[]) => findChatReplies(messageIds, { findReplies }),
};
