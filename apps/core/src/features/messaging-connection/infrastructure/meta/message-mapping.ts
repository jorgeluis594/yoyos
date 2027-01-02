import { z } from "zod";
import { isStorableText, parseExternalUserId, type ProviderMessage, type ProviderPerson } from "@core/src/features/chats";
import type { ProtocolMessageId } from "@core/src/features/chats/domain/mobile-message";
import { parseContactPhone, parseContactUsername } from "@core/src/features/contacts";

/** The shapes of one message of Meta's notices, and of who it is with. */

const text = z.string().refine(isStorableText);
/** Seconds since 1970, which Meta writes as a number or as its digits. */
const timestamp = z.union([z.string().regex(/^\d{1,11}$/).transform(Number), z.number().int()]).pipe(z.number().int().positive().max(100_000_000_000));

const messageSchema = z.object({ id: text.pipe(z.string().min(1).max(512)), timestamp, type: z.string(), group_id: z.unknown().optional() });
const textSchema = z.object({ text: z.object({ body: text.pipe(z.string().min(1)) }) });
const imageSchema = z.object({ image: z.object({ id: text.pipe(z.string().min(1).max(512)), caption: text.optional() }) });
const audioSchema = z.object({ audio: z.object({ id: text.pipe(z.string().min(1).max(512)) }) });

export type MessageReading = ProviderMessage | "unsupported" | "invalid";

/** Text, images and audios of one person; a group, a reaction, an edit or a deletion is not read further. */
export function providerMessageOf(value: unknown, direction: ProviderMessage["direction"]): MessageReading {
  const message = messageSchema.safeParse(value);
  if (!message.success) return "invalid";
  const { id, timestamp: seconds, type, group_id } = message.data;
  if (group_id !== undefined || (type !== "text" && type !== "image" && type !== "audio")) return "unsupported";
  const base = { externalMessageId: id as ProtocolMessageId, direction, sentAt: new Date(seconds * 1000) };
  if (type === "text") {
    const read = textSchema.safeParse(value);
    return read.success ? { ...base, content: { type, text: read.data.text.body } } : "invalid";
  }
  if (type === "audio") {
    const read = audioSchema.safeParse(value);
    return read.success ? { ...base, content: { type, mediaId: read.data.audio.id } } : "invalid";
  }
  const read = imageSchema.safeParse(value);
  return read.success ? { ...base, content: { type, mediaId: read.data.image.id, caption: read.data.image.caption || null } } : "invalid";
}

/**
 * The person by Meta's identifier. A number or a username that Yoyos cannot keep is left out: the message still enters.
 * `phone` comes as digits.
 */
export function providerPersonOf(externalUserId: string | undefined, phone: string | undefined, username: string | undefined): ProviderPerson | null {
  const id = externalUserId === undefined ? null : parseExternalUserId(externalUserId);
  if (id === null) return null;
  const number = phone === undefined ? null : parseContactPhone(`+${phone.replace(/^\+/, "")}`);
  const name = username === undefined || !isStorableText(username) ? null : parseContactUsername(username.replace(/^@/, ""));
  return { externalUserId: id, phone: number?.success ? number.data : null, username: name?.success ? name.data : null };
}
