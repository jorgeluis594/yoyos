import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import { ensureWhatsAppContact, lockContact, recordContactDetails } from "@core/src/features/contacts";
import { storeMobileMessage } from "@core/src/features/chats/application/store-mobile-message";
import { chatRepository } from "@core/src/features/chats/infrastructure/chat-repository";
import { reportPairedCopies } from "@core/src/features/chats/infrastructure/message-copy-repository";
import { markCopiesOfReply, recordChatActivity } from "@core/src/features/chats/infrastructure/chat-activity-repository";
import { findReplyCopies } from "@core/src/features/chats/reply-copies";
import { mobileMessageRepository } from "@core/src/features/chats/infrastructure/mobile-message-repository";
import type { NewMobileMessage, RegisterMobileMessageError, StoreOutcome } from "@core/src/features/chats/domain/mobile-message";
import { withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

const invalidStoredData = { code: "INVALID_STORED_DATA", message: "Invalid stored message" } as const;
const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to persist message" } as const;

export async function storeOnce(input: NewMobileMessage): Promise<Result<StoreOutcome, RegisterMobileMessageError>> {
  return withTenantIsolation(input.companyId, async () => {
    try {
      const stored = await storeMobileMessage(input, {
        ensureContact: async (identity) => {
          const result = await ensureWhatsAppContact(identity);
          return result.success ? result : err(result.error.code === "PERSISTENCE_UNAVAILABLE" ? unavailable : invalidStoredData);
        },
        recordContactDetails: async (contactId, report) => {
          const result = await recordContactDetails(contactId, report);
          return result.success ? result : err(unavailable);
        },
        ensureChat: async (contactId) => {
          const result = await chatRepository.ensureChat(contactId);
          return result.success ? result : err(result.error.code === "PERSISTENCE_UNAVAILABLE" ? unavailable : invalidStoredData);
        },
        lockContact: async (contactId) => {
          const result = await lockContact(contactId);
          return result.success ? result : err(result.error.code === "PERSISTENCE_UNAVAILABLE" ? unavailable : invalidStoredData);
        },
        storeCopy: mobileMessageRepository.storeCopy,
        findReplyCopies,
        markCopiesOfReply,
        recordChatActivity,
        now: () => new Date(),
        recordIncomingTime: (chatId, at) => chatRepository.recordIncomingTime(chatId, at),
        transaction: withinTransaction,
      });
      if (stored.success && stored.data.paired) reportPairedCopies([{ row: stored.data.message, paired: stored.data.paired }]);
      return stored;
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_commit_mobile_message", err: cause }, "unable_to_commit_mobile_message");
      return err(unavailable satisfies RegisterMobileMessageError);
    }
  });
}
