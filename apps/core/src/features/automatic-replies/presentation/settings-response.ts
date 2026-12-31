import type { ReplySettingsResponse } from "@shared/contracts/automatic-replies";
import type { ReplySettingsView } from "@core/src/features/automatic-replies/application/reply-settings";

export const toReplySettingsResponse = (view: ReplySettingsView): ReplySettingsResponse =>
  ({ version: 1, on: view.on, availability: view.availability, pauseMinutes: view.pauseMinutes });
