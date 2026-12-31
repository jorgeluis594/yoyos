import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MessageCreated } from "@core/src/features/chats/application/events";
import type { ChatMessageId, CompanyId, RegisterMobileMessageError } from "@core/src/features/chats/domain/mobile-message";
import { releasableMessages, type ReleasableMessage } from "@core/src/features/chats/domain/release";
import type { EventMetadata } from "@core/src/shared/events/application/contracts";

export type ReleaseError = RegisterMobileMessageError;

/** How far back an unpublished message is still published: the time the provider repeats a delivery. */
export const releaseLookbackMs = 7 * 24 * 60 * 60 * 1000;

export type UnreleasedMessage = ReleasableMessage & Readonly<{ sentAt: Date | null }>;

export type ReleaseChatMessagesDependencies = Readonly<{
  /** New messages of the chat without a published event, received since `since` plus `messageId`, in `(receivedAt, sentAt, id)` order. */
  findUnreleased: (query: Readonly<{ chatId: string; since: Date; messageId?: string }>) => Promise<Result<readonly UnreleasedMessage[], ReleaseError>>;
  dispatch: (payload: MessageCreated, metadata: EventMetadata) => Promise<Result<void, ReleaseError>>;
  markDispatched: (companyId: CompanyId, messageId: ChatMessageId, at: Date) => Promise<Result<void, ReleaseError>>;
  publishHeldDue: (chatId: string, delaySeconds: number) => Promise<Result<void, ReleaseError>>;
  reportSkipped: (entry: Readonly<{ companyId: CompanyId; chatId: string; messageId: string; errorCode: string }>) => void;
  companyId: () => CompanyId;
  now: () => Date;
  waitMs: number;
}>;

const refusedForGood = (error: ReleaseError) => error.code === "INVALID_EVENT" || error.code === "INVALID_STORED_DATA";

/**
 * The only way a stored message is read: publishes, in order, everything of the chat that no photo holds. A message refused for good is skipped so
 * the newer ones go on; only the caller that brought it (`messageId`) gets its error. Runs in the company's context, after the commit.
 */
export async function releaseChatMessages(input: Readonly<{ chatId: string; messageId?: string }>, dependencies: ReleaseChatMessagesDependencies):
  Promise<Result<Readonly<{ released: number }>, ReleaseError>> {
  const companyId = dependencies.companyId();
  const found = await dependencies.findUnreleased({ chatId: input.chatId, since: new Date(dependencies.now().getTime() - releaseLookbackMs),
    ...(input.messageId === undefined ? {} : { messageId: input.messageId }) });
  if (!found.success) return found;
  const { released, heldUntil } = releasableMessages(found.data, dependencies.now(), dependencies.waitMs);
  let count = 0;
  let own: ReleaseError | null = null;
  for (const message of released) {
    const messageId = message.id as ChatMessageId;
    let published = await dependencies.dispatch({ companyId, chatId: input.chatId, messageId }, { eventId: messageId, occurredAt: message.receivedAt.toISOString() });
    if (published.success) published = await dependencies.markDispatched(companyId, messageId, dependencies.now());
    if (published.success) count += 1;
    else if (refusedForGood(published.error)) {
      dependencies.reportSkipped({ companyId, chatId: input.chatId, messageId, errorCode: published.error.code });
      if (messageId === input.messageId) own = published.error;
    } else return published;
  }
  if (heldUntil !== null) {
    const scheduled = await dependencies.publishHeldDue(input.chatId, Math.max(1, Math.ceil((heldUntil.getTime() - dependencies.now().getTime()) / 1000)));
    if (!scheduled.success) return scheduled;
  }
  return own ? err(own) : ok({ released: count });
}
