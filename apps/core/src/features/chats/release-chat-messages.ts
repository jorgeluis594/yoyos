import { createReleaseChatMessages } from "@core/src/features/chats/chat-release";
import { applicationPublisher } from "@core/src/features/chats/infrastructure/application-publisher";

/** See `createReleaseChatMessages`; publishes through the process's event bus. */
export const releaseChatMessages = createReleaseChatMessages(applicationPublisher);
