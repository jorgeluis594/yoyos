import { request } from "@mobile/composition/auth";
import { createReplySettingsApi } from "@mobile/features/automatic-replies/infrastructure/reply-settings-api";

export const replySettings = createReplySettingsApi(request);
