import { type ChatMessage, type Contact } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { whatsAppMessageIdentitySchema } from "@shared/contracts/whatsapp-messages";
import type { ImageId, NewMobileMessage, MobileMessage, RegisterMobileMessageError, StoreOutcome } from "@core/src/features/chats/domain/mobile-message";
import { prisma } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

const invalidStoredData = { code: "INVALID_STORED_DATA", message: "Invalid stored message" } as const;
const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to persist message" } as const;
type MessageRow = ChatMessage & { chat: { companyId: string; contact: Contact } };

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
  uploadedByUserId: z.string().min(1),
  registeredBySessionId: z.string().min(1).nullable(),
  sentFromAppByUserId: z.string().min(1).nullable(),
  fromHistory: z.boolean(),
  chat: z.object({ companyId: z.string(), contact: z.object({ companyId: z.string() }) }),
});
const storedRowSchema = z.union([
  storedRowBase.extend({ type: z.literal("text"), text: z.string(), caption: z.null(), imageId: z.null() }),
  storedRowBase.extend({ type: z.literal("image"), text: z.null(), imageId: z.uuid() }),
]).refine((row) => row.source === (row.direction === "incoming" ? "contact" : "seller")
  && row.chat.companyId === row.companyId && row.chat.contact.companyId === row.companyId
  // History is never published.
  && !(row.fromHistory && row.eventDispatchedAt !== null));

export function mapMobileMessage(row: MessageRow): Result<MobileMessage, RegisterMobileMessageError> {
  const stored = storedRowSchema.safeParse(row);
  if (!stored.success) return err(invalidStoredData);
  const identity = whatsAppMessageIdentitySchema.safeParse({
    id: row.externalId, accountId: row.chat.contact.whatsappAccountId, chatId: row.chat.contact.whatsappLid,
    whatsappMessageId: row.whatsappMessageId, direction: row.direction, ...(row.sentAt === null ? {} : { timestamp: row.sentAt.getTime() }),
  });
  if (!identity.success) return err(invalidStoredData);
  return ok({
    id: row.id as MobileMessage["id"], companyId: row.companyId as MobileMessage["companyId"], chatId: row.chatId,
    externalId: identity.data.id as MobileMessage["externalId"],
    accountId: identity.data.accountId as MobileMessage["accountId"],
    remoteChatId: identity.data.chatId as MobileMessage["remoteChatId"],
    whatsappMessageId: identity.data.whatsappMessageId as MobileMessage["whatsappMessageId"],
    direction: identity.data.direction, sentAt: row.sentAt, receivedAt: row.receivedAt,
    uploadedByUserId: stored.data.uploadedByUserId, registeredBySessionId: stored.data.registeredBySessionId, content: stored.data.type === "text"
      ? { type: "text", text: stored.data.text }
      : { type: "image", caption: row.caption, imageId: stored.data.imageId as ImageId },
    eventDispatchedAt: row.eventDispatchedAt, sentFromAppByUserId: stored.data.sentFromAppByUserId,
    fromHistory: stored.data.fromHistory,
  });
}

export const mobileMessageRepository = {
  async insertAndRead(input: NewMobileMessage, chatId: string): Promise<Result<StoreOutcome, RegisterMobileMessageError>> {
    try {
      // A history row that becomes new keeps its text, caption, image and send time: it is the same WhatsApp message.
      // A returned id is this input's when the row was created, another's when a history row became new; nothing changed without one.
      const written = await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO "ChatMessage" ("id", "companyId", "chatId", "externalId", "whatsappMessageId", "direction", "source", "type", "text", "caption", "sentAt", "receivedAt", "imageId", "uploadedByUserId", "registeredBySessionId", "sentFromAppByUserId", "fromHistory")
        VALUES (${input.id}::uuid, ${input.companyId}::uuid, ${chatId}::uuid, ${input.externalId}, ${input.whatsappMessageId},
          ${input.direction}::"MessageDirection", ${input.direction === "incoming" ? "contact" : "seller"}::"MessageSource",
          ${input.content.type}::"MessageType", ${input.content.type === "text" ? input.content.text : null},
          ${input.content.type === "image" ? input.content.caption : null}, ${input.sentAt}, ${input.receivedAt},
          ${input.content.type === "image" ? input.content.imageId : null}::uuid, ${input.uploadedByUserId}, ${input.registeredBySessionId}, ${input.sentFromAppByUserId ?? null}, ${input.history})
        ON CONFLICT ("companyId", "chatId", "whatsappMessageId") DO UPDATE
          SET "fromHistory" = false, "receivedAt" = EXCLUDED."receivedAt", "uploadedByUserId" = EXCLUDED."uploadedByUserId",
              "registeredBySessionId" = EXCLUDED."registeredBySessionId", "sentFromAppByUserId" = EXCLUDED."sentFromAppByUserId"
          WHERE "ChatMessage"."fromHistory" AND NOT EXCLUDED."fromHistory"
        RETURNING "id"
      `;
      const row = await prisma.chatMessage.findFirst({ where: { companyId: input.companyId, chatId, whatsappMessageId: input.whatsappMessageId }, include: { chat: { include: { contact: true } } } });
      if (!row) return err(invalidStoredData);
      const mapped = mapMobileMessage(row);
      return mapped.success ? ok({ created: written[0]?.id === input.id, becameNew: written.length === 1 && written[0]!.id !== input.id, message: mapped.data }) : mapped;
    } catch (cause) {
      if (!isPersistenceFailure(cause)) throw cause;
      log.error({ event: "unable_to_store_mobile_message", err: cause }, "unable_to_store_mobile_message");
      return err(unavailable);
    }
  },
};
