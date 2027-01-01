import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { BringPhotoError, SettleResult } from "@core/src/features/chats/application/bring-message-photo";
import { isSameMessage, type CopyRow } from "@core/src/features/chats/domain/message-copy";
import { copyWindowMs } from "@core/src/features/chats/infrastructure/chat-timing";
import { mapCopyRow } from "@core/src/features/chats/infrastructure/message-copy-repository";
import { lockContact } from "@core/src/features/contacts";
import { getCompanyId, prisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to persist message" } as const;
const invalid = { code: "INVALID_STORED_DATA", message: "Invalid stored message" } as const;
const withHash = { image: { select: { contentHash: true } } } as const;

async function guarded<T>(event: string, messageId: string, operation: () => Promise<Result<T, BringPhotoError>>): Promise<Result<T, BringPhotoError>> {
  try {
    return await operation();
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event, companyId: getCompanyId(), messageId, errorCode: "PERSISTENCE_UNAVAILABLE" }, event);
    return err(unavailable);
  }
}

export function isPhotoPending(messageId: string) {
  return guarded("unable_to_read_message_photo", messageId, async () =>
    ok(await prisma.chatMessage.count({ where: { companyId: getCompanyId(), id: messageId, photoState: "pending" } }) === 1));
}

/** The pending row of the chat, read again under the contact lock; null when it is gone or already settled. */
async function lockedPendingRow(chatId: string, messageId: string): Promise<Result<CopyRow | null, BringPhotoError>> {
  const companyId = getCompanyId();
  const chat = await prisma.chat.findFirst({ where: { companyId, id: chatId }, select: { contactId: true } });
  if (!chat) return ok(null);
  const locked = await lockContact(chat.contactId);
  if (!locked.success) return locked;
  const row = await prisma.chatMessage.findFirst({ where: { companyId, chatId, id: messageId, photoState: "pending" }, include: withHash });
  if (!row) return ok(null);
  const mapped = mapCopyRow(row);
  return mapped ? ok(mapped) : err(invalid);
}

/** The phone's own row of the same file, when it stored it under another identifier. */
async function phoneRowOf(chatId: string, pending: CopyRow, contentHash: string | null): Promise<CopyRow | null> {
  if (contentHash === null || pending.sentAt === null || pending.content.type !== "image") return null;
  const windowMs = copyWindowMs();
  const incoming = { ...pending, content: { ...pending.content, contentHash } };
  const rows = await prisma.chatMessage.findMany({ where: { companyId: getCompanyId(), chatId, pairedMessageId: null, uploadedByUserId: { not: null },
    image: { contentHash }, sentAt: { gte: new Date(pending.sentAt.getTime() - windowMs), lte: new Date(pending.sentAt.getTime() + windowMs) } }, include: withHash });
  const apart = (row: CopyRow) => Math.abs(row.sentAt!.getTime() - pending.sentAt!.getTime());
  return rows.flatMap((row) => mapCopyRow(row) ?? []).filter((row) => isSameMessage(row, incoming, windowMs)).sort((a, b) => apart(a) - apart(b))[0] ?? null;
}

export function settlePhoto({ chatId, messageId, imageId }: Readonly<{ chatId: string; messageId: string; imageId: string }>) {
  return guarded<SettleResult>("unable_to_settle_message_photo", messageId, () => withinTransaction(async (): Promise<Result<SettleResult, BringPhotoError>> => {
    const companyId = getCompanyId();
    const pending = await lockedPendingRow(chatId, messageId);
    if (!pending.success) return pending;
    if (!pending.data) return ok({ kind: "not_pending" });
    const image = await prisma.image.findFirst({ where: { companyId, id: imageId }, select: { contentHash: true } });
    const phone = await phoneRowOf(chatId, pending.data, image?.contentHash ?? null);
    if (!phone) {
      await prisma.chatMessage.updateMany({ where: { companyId, id: messageId }, data: { imageId, photoState: null } });
      return ok({ kind: "stored" });
    }
    await prisma.chatMessage.deleteMany({ where: { companyId, id: messageId } });
    const becameNew = phone.fromHistory && !pending.data.fromHistory;
    const published = await prisma.chatMessage.count({ where: { companyId, id: phone.id, eventDispatchedAt: { not: null } } }) === 1;
    // Unpublished, it takes the earlier reception, so a text that came after the photo still goes after it.
    const earlier = !published && pending.data.receivedAt < phone.receivedAt;
    await prisma.chatMessage.updateMany({ where: { companyId, id: phone.id }, data: {
      pairedMessageId: pending.data.whatsappMessageId,
      ...(becameNew ? { fromHistory: false, receivedAt: pending.data.receivedAt, uploadedByUserId: null, registeredBySessionId: null, sentFromAppByUserId: null }
        : earlier ? { receivedAt: pending.data.receivedAt } : {}),
    } });
    return ok({ kind: "paired", messageId: phone.id, deltaMs: Math.abs(phone.sentAt!.getTime() - pending.data.sentAt!.getTime()) });
  }));
}

export function giveUpPhoto({ chatId, messageId }: Readonly<{ chatId: string; messageId: string }>) {
  return guarded<boolean>("unable_to_give_up_message_photo", messageId, () => withinTransaction(async (): Promise<Result<boolean, BringPhotoError>> => {
    const companyId = getCompanyId();
    const pending = await lockedPendingRow(chatId, messageId);
    if (!pending.success) return pending;
    if (!pending.data) return ok(false);
    // An old photo enters neither with nor without its caption.
    if (pending.data.fromHistory) await prisma.chatMessage.deleteMany({ where: { companyId, id: messageId } });
    else await prisma.chatMessage.updateMany({ where: { companyId, id: messageId }, data: { photoState: "unavailable" } });
    return ok(true);
  }));
}
