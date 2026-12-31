import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId, ImageId, MobileMessageInput, NewMobileMessage, RegisterMobileMessageError, RegisterOutcome, RegistrationContext, StoreOutcome } from "@core/src/features/chats/domain/mobile-message";

type Failure = RegisterMobileMessageError;
export type RegisterMobileMessageDependencies = Readonly<{
  findImage: (imageId: ImageId) => Promise<Result<boolean, Failure>>;
  /** Whether the person belongs to the company. */
  isCompanyUser: (userId: string, companyId: RegistrationContext["companyId"]) => Promise<Result<boolean, Failure>>;
  reportUnknownSender: (companyId: RegistrationContext["companyId"], messageId: ChatMessageId) => void;
  reportBecameNew: (companyId: RegistrationContext["companyId"], messageId: ChatMessageId) => void;
  storeOnce: (input: NewMobileMessage) => Promise<Result<StoreOutcome, Failure>>;
  /** See `releaseChatMessages`. */
  releaseChatMessages: (input: Readonly<{ chatId: string; messageId: ChatMessageId }>) => Promise<Result<unknown, Failure>>;
  newMessageId: () => ChatMessageId;
}>;

export async function registerMobileMessage(input: MobileMessageInput, context: RegistrationContext, dependencies: RegisterMobileMessageDependencies): Promise<Result<RegisterOutcome, Failure>> {
  if (input.content.type === "image") {
    const image = await dependencies.findImage(input.content.imageId);
    if (!image.success) return image;
    if (!image.data) return err({ code: "IMAGE_NOT_FOUND", message: "Image is unavailable" });
  }
  // The sender travels in the body because another person may sync the message. One who is not of the company never blocks it.
  const sender = input.sentFromAppByUserId ?? null;
  let knownSender = true;
  if (sender !== null && sender !== context.uploadedByUserId) {
    const found = await dependencies.isCompanyUser(sender, context.companyId);
    if (!found.success) return found;
    knownSender = found.data;
  }
  const stored = await dependencies.storeOnce({ ...input, ...context, sentFromAppByUserId: knownSender ? sender : null, id: dependencies.newMessageId() });
  if (!stored.success) return stored;
  const { created, becameNew, filledPhoto, message } = stored.data;
  if (message.companyId !== context.companyId) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored message" });
  if ((created || becameNew) && !knownSender) dependencies.reportUnknownSender(message.companyId, message.id);
  if (becameNew) dependencies.reportBecameNew(message.companyId, message.id);
  // History is never read, not even when the stored row is already new; but a history copy can give a waiting new photo its file.
  if (!message.fromHistory && ((!input.history && !message.eventDispatchedAt) || filledPhoto)) {
    // ponytail: Without another POST or another message of the chat a pending event cannot recover; autonomous recovery needs a durable relay.
    const released = await dependencies.releaseChatMessages({ chatId: message.chatId, messageId: message.id });
    if (!released.success) return released;
  }
  return ok({ status: created ? "stored" : "duplicate", messageId: message.id, eventId: message.id, receivedAt: message.receivedAt });
}
