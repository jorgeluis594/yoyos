import type { ChatMessage, Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { planMessageCopies, wayOf, type CopyContent, type CopyOutcome, type CopyRow, type IncomingCopy } from "@core/src/features/chats/domain/message-copy";
import { copyWindowMs } from "@core/src/features/chats/infrastructure/chat-timing";
import type { RegisterMobileMessageError } from "@core/src/features/chats/domain/mobile-message";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";

const invalidStoredData = { code: "INVALID_STORED_DATA", message: "Invalid stored message" } as const;
const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to persist message" } as const;

type Row = ChatMessage & { image: { contentHash: string | null } | null };

const photoState = z.enum(["pending", "unavailable"]).nullable();
const content = z.union([
  z.object({ type: z.literal("text"), text: z.string(), caption: z.null(), imageId: z.null(), photoState: z.null(), chosenOption: z.string().nullish() }),
  // A photo has its file or the reason it has none, never both.
  z.object({ type: z.literal("image"), text: z.null(), caption: z.string().nullable(), imageId: z.uuid().nullable(), photoState })
    .refine((row) => (row.imageId === null) !== (row.photoState === null)),
  z.object({ type: z.literal("audio"), text: z.null(), caption: z.null(), imageId: z.null(), photoState: z.null(), audioMediaId: z.string().min(1), audioKey: z.string().min(1).nullable() }),
]);

function contentOf(stored: z.infer<typeof content>, contentHash: string | null): CopyContent {
  if (stored.type === "text") return { type: "text", text: stored.text, ...stored.chosenOption ? { chosenOption: stored.chosenOption } : {} };
  if (stored.type === "audio") return { type: "audio", mediaId: stored.audioMediaId, key: stored.audioKey };
  return { type: "image", caption: stored.caption, imageId: stored.imageId, photoState: stored.photoState, contentHash };
}

export function mapCopyRow(row: Row): CopyRow | null {
  const parsed = content.safeParse(row);
  if (!parsed.success) return null;
  return {
    id: row.id, externalId: row.externalId, whatsappMessageId: row.whatsappMessageId, pairedMessageId: row.pairedMessageId, direction: row.direction,
    sentAt: row.sentAt, receivedAt: row.receivedAt, fromHistory: row.fromHistory, uploadedByUserId: row.uploadedByUserId,
    registeredBySessionId: row.registeredBySessionId, sentFromAppByUserId: row.sentFromAppByUserId,
    content: contentOf(parsed.data, row.image?.contentHash ?? null),
  };
}

const withHash = { image: { select: { contentHash: true } } } as const;

const columns = (row: CopyRow) => ({
  pairedMessageId: row.pairedMessageId, fromHistory: row.fromHistory, receivedAt: row.receivedAt, uploadedByUserId: row.uploadedByUserId,
  registeredBySessionId: row.registeredBySessionId, sentFromAppByUserId: row.sentFromAppByUserId,
  imageId: row.content.type === "image" ? row.content.imageId : null, photoState: row.content.type === "image" ? row.content.photoState : null,
  chosenOption: row.content.type === "text" ? row.content.chosenOption ?? null : null,
});

/** The hashes of the files the phone's copies bring, which the comparison of photos needs. */
async function withFileHashes(copies: readonly IncomingCopy[]): Promise<readonly IncomingCopy[]> {
  const ids = copies.flatMap((copy) => copy.content.type === "image" && copy.content.imageId !== null ? [copy.content.imageId] : []);
  if (!ids.length) return copies;
  const hashes = new Map((await prisma.image.findMany({ where: { id: { in: ids } }, select: { id: true, contentHash: true } })).map((image) => [image.id, image.contentHash]));
  return copies.map((copy) => copy.content.type === "image" && copy.content.imageId !== null
    ? { ...copy, content: { ...copy.content, contentHash: hashes.get(copy.content.imageId) ?? null } } : copy);
}

/** The unpaired rows of the other way sent close to any of the copies. */
function candidates(chatId: string, copies: readonly IncomingCopy[], windowMs: number): Prisma.ChatMessageWhereInput | null {
  const times = copies.flatMap((copy) => copy.sentAt === null ? [] : [copy.sentAt.getTime()]);
  if (!times.length) return null;
  // Every copy of one call comes the same way.
  const phone = wayOf(copies[0]!) === "phone";
  return { companyId: getCompanyId(), chatId, pairedMessageId: null, uploadedByUserId: phone ? null : { not: null },
    sentAt: { gte: new Date(Math.min(...times) - windowMs), lte: new Date(Math.max(...times) + windowMs) } };
}

/**
 * Stores what one way brought of a chat, joining it with what the other way already stored. The caller holds the contact lock inside its
 * transaction, which is what keeps two copies of one message from becoming two rows.
 */
export async function storeMessageCopies(chatId: string, brought: readonly IncomingCopy[]): Promise<Result<readonly CopyOutcome[], RegisterMobileMessageError>> {
  const companyId = getCompanyId();
  const windowMs = copyWindowMs();
  try {
    const copies = await withFileHashes(brought);
    const identifiers = copies.map((copy) => copy.whatsappMessageId);
    const rows: Row[] = await prisma.chatMessage.findMany({ where: { companyId, chatId,
      OR: [{ whatsappMessageId: { in: identifiers } }, { pairedMessageId: { in: identifiers } }] }, include: withHash });
    const near = candidates(chatId, copies, windowMs);
    if (near) rows.push(...await prisma.chatMessage.findMany({ where: near, include: withHash }));
    const stored: CopyRow[] = [];
    for (const row of new Map(rows.map((row) => [row.id, row])).values()) {
      const mapped = mapCopyRow(row);
      if (!mapped) return err(invalidStoredData);
      stored.push(mapped);
    }
    const plan = planMessageCopies(stored, copies, windowMs);
    if (plan.inserted.length) await prisma.chatMessage.createMany({ data: plan.inserted.map((row) => ({
      id: row.id, companyId, chatId, externalId: row.externalId, whatsappMessageId: row.whatsappMessageId, direction: row.direction,
      source: row.direction === "incoming" ? "contact" as const : "seller" as const, type: row.content.type,
      text: row.content.type === "text" ? row.content.text : null, caption: row.content.type === "image" ? row.content.caption : null,
      audioMediaId: row.content.type === "audio" ? row.content.mediaId : null,
      sentAt: row.sentAt, ...columns(row),
    })) });
    for (const row of plan.changed) await prisma.chatMessage.updateMany({ where: { companyId, id: row.id }, data: columns(row) });
    return ok(plan.outcomes);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    // The error may quote the message, so only the event is logged.
    log.error({ event: "unable_to_store_chat_message", companyId, chatId, errorCode: "PERSISTENCE_UNAVAILABLE" }, "unable_to_store_chat_message");
    return err(unavailable);
  }
}

/** Logged after the commit of the transaction that joined the two ways. */
export function reportPairedCopies(outcomes: readonly Readonly<{ row: Readonly<{ id: string }>; paired: CopyOutcome["paired"] }>[]): void {
  for (const { row, paired } of outcomes) {
    if (paired) log.info({ event: "message_copy_paired", companyId: getCompanyId(), messageId: row.id, by: paired.by, deltaMs: paired.deltaMs }, "message_copy_paired");
  }
}
