import { type ChatMessage } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MobileMessage, ReceivedMobileMessage, RegisterMobileMessageError, StoreOutcome } from "@core/src/features/chats/domain/mobile-message";
import type { IncomingCopy } from "@core/src/features/chats/domain/message-copy";
import { reportPairedCopies, storeMessageCopies } from "@core/src/features/chats/infrastructure/message-copy-repository";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

const invalidStoredData = { code: "INVALID_STORED_DATA", message: "Invalid stored message" } as const;
const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to persist message" } as const;
type MessageRow = ChatMessage & { chat: { companyId: string } };

const validDate = (date: Date) => Number.isFinite(date.getTime()) && z.iso.datetime({ offset: false }).safeParse(date.toISOString()).success;
const storedDate = z.date().refine(validDate);

// Invariants of a stored row: a seller or contact source matching the direction, and content columns that
// belong to the message type.
const storedRowBase = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  chatId: z.uuid(),
  direction: z.enum(["incoming", "outgoing"]),
  source: z.enum(["contact", "seller"]),
  sentAt: storedDate.nullable(),
  receivedAt: storedDate,
  eventDispatchedAt: storedDate.nullable(),
  uploadedByUserId: z.string().min(1).nullable(),
  fromHistory: z.boolean(),
  chat: z.object({ companyId: z.string() }),
});
const storedRowSchema = z.union([
  storedRowBase.extend({ type: z.literal("text"), text: z.string(), caption: z.null(), imageId: z.null(), photoState: z.null() }),
  // A photo of the provider may still lack its file.
  storedRowBase.extend({ type: z.literal("image"), text: z.null(), imageId: z.uuid().nullable(), photoState: z.enum(["pending", "unavailable"]).nullable() })
    .refine((row) => (row.imageId === null) !== (row.photoState === null)),
]).refine((row) => row.source === (row.direction === "incoming" ? "contact" : "seller") && row.chat.companyId === row.companyId
  // History is never published.
  && !(row.fromHistory && row.eventDispatchedAt !== null));

export function mapMobileMessage(row: MessageRow): Result<MobileMessage, RegisterMobileMessageError> {
  const stored = storedRowSchema.safeParse(row);
  if (!stored.success) return err(invalidStoredData);
  const { id, companyId, chatId, direction, sentAt, receivedAt, fromHistory, eventDispatchedAt } = stored.data;
  return ok({ id: id as MobileMessage["id"], companyId: companyId as MobileMessage["companyId"], chatId, direction, sentAt, receivedAt, fromHistory, eventDispatchedAt });
}

const phoneCopy = (input: ReceivedMobileMessage): IncomingCopy => ({
  id: input.id, externalId: input.externalId, whatsappMessageId: input.whatsappMessageId, direction: input.direction, sentAt: input.sentAt,
  receivedAt: input.receivedAt, history: input.history, uploadedByUserId: input.uploadedByUserId, registeredBySessionId: input.registeredBySessionId,
  sentFromAppByUserId: input.sentFromAppByUserId ?? null,
  content: input.content.type === "text"
    ? { type: "text", text: input.content.text }
    : { type: "image", caption: input.content.caption, imageId: input.content.imageId, photoState: null, contentHash: null },
});

export const mobileMessageRepository = {
  /** Requires the caller's transaction and contact lock; see `storeMessageCopies`. */
  async storeCopy(input: ReceivedMobileMessage, chatId: string): Promise<Result<StoreOutcome, RegisterMobileMessageError>> {
    const stored = await storeMessageCopies(chatId, [phoneCopy(input)]);
    if (!stored.success) return stored;
    const [outcome] = stored.data;
    if (!outcome) return err(invalidStoredData);
    reportPairedCopies(stored.data);
    try {
      const row = await prisma.chatMessage.findFirst({ where: { companyId: getCompanyId(), id: outcome.row.id }, include: { chat: { select: { companyId: true } } } });
      if (!row) return err(invalidStoredData);
      const mapped = mapMobileMessage(row);
      return mapped.success ? ok({ created: outcome.created, becameNew: outcome.becameNew, filledPhoto: outcome.tookImage, message: mapped.data }) : mapped;
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_store_mobile_message", err: cause }, "unable_to_store_mobile_message");
      return err(unavailable);
    }
  },
};
