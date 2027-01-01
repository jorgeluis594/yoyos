import { releaseChatMessages as release } from "@core/src/features/chats/application/release-chat-messages";
import { photoWaitMs } from "@core/src/features/chats/infrastructure/chat-timing";
import type { CompanyId } from "@core/src/features/chats/domain/mobile-message";
import { dispatchMessageRecorded, markEventDispatched, publishHeldMessagesDue, type ChatEventPublisher } from "@core/src/features/chats/infrastructure/mobile-message-dispatch";
import { findUnreleasedMessages } from "@core/src/features/chats/infrastructure/release-repository";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";

/** The release of a chat over a given publisher. It runs in the company's context, after the commit that stored or changed a message. */
export function createReleaseChatMessages(publisher: ChatEventPublisher) {
  return (input: Readonly<{ chatId: string; messageId?: string }>) => {
    return release(input, {
      findUnreleased: findUnreleasedMessages,
      dispatch: (payload, metadata) => dispatchMessageRecorded(publisher, payload, metadata),
      markDispatched: markEventDispatched,
      publishHeldDue: (chatId, delaySeconds) => publishHeldMessagesDue(publisher, { companyId: getCompanyId() as CompanyId, chatId }, delaySeconds),
      reportSkipped: (entry) => log.error({ event: "message_release_skipped", ...entry }, "message_release_skipped"),
      companyId: () => getCompanyId() as CompanyId,
      now: () => new Date(),
      waitMs: photoWaitMs(),
    });
  };
}
