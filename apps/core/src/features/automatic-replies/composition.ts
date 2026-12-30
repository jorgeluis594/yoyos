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
import { withinTransaction } from "@core/src/shared/infrastructure/persistance";

/** Each task of the feature adds its own exports here. */
export { notConnectedReplySender } from "@core/src/features/automatic-replies/infrastructure/not-connected-reply-sender";
export { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";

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
