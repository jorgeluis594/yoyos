import { applicationEventBus } from "@core/src/composition/event-bus";
import type { ChatEventPublisher } from "@core/src/features/chats/infrastructure/mobile-message-dispatch";

/** The process's event bus, read on each publication. A file that imports this one reaches `composition/event-handlers.ts`. */
export const applicationPublisher: ChatEventPublisher = { publish: (...args) => applicationEventBus().provider.publish(...args) };
