import { err, ok } from "@shared/functional";
import type { ReplySender } from "@core/src/features/automatic-replies/application/reply-sender";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import { messagingConnectedState, providerMessageSender } from "@core/src/features/messaging-connection/sending-composition";

const sendProviderMessage = providerMessageSender(recordTeamNotice);

/** The replies' port over the only exit to the provider. */
export const providerReplySender: ReplySender = {
  connectionState: async (companyId) => {
    const connected = await messagingConnectedState(companyId);
    if (!connected.success) return err({ code: "PERSISTENCE_UNAVAILABLE", message: connected.error.message });
    return ok(connected.data ? "connected" : "not_connected");
  },
  send: ({ companyId, replyId, chatId, message, startedAt, afterLimit = "stop" }, signal) =>
    sendProviderMessage({ companyId, chatId, reference: replyId, startedAt, message, afterLimit }, signal),
};
