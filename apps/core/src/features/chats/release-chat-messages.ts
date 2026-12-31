import { releaseChatMessages as release } from "@core/src/features/chats/application/release-chat-messages";
import { photoWaitMs } from "@core/src/features/chats/domain/chat-timing";
import type { CompanyId } from "@core/src/features/chats/domain/mobile-message";
import { dispatchMessageRecorded, markEventDispatched, publishHeldMessagesDue } from "@core/src/features/chats/infrastructure/mobile-message-dispatch";
import { findUnreleasedMessages } from "@core/src/features/chats/infrastructure/release-repository";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";

/** Runs in the company's context, after the commit that stored or changed a message. */
export function releaseChatMessages(input: Readonly<{ chatId: string; messageId?: string }>) {
  return release(input, {
    findUnreleased: findUnreleasedMessages,
    dispatch: dispatchMessageRecorded,
    markDispatched: markEventDispatched,
    publishHeldDue: (chatId, delaySeconds) => publishHeldMessagesDue({ companyId: getCompanyId() as CompanyId, chatId }, delaySeconds),
    reportSkipped: (entry) => log.error({ event: "message_release_skipped", ...entry }, "message_release_skipped"),
    companyId: () => getCompanyId() as CompanyId,
    now: () => new Date(),
    waitMs: photoWaitMs(),
  });
}
