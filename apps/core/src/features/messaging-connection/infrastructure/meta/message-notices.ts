import { z } from "zod";
import type { ProviderMessage } from "@core/src/features/chats/domain/provider-message";
import type { ProviderDelivery, ProviderMessageGroup } from "@core/src/features/messaging-connection/domain/provider-delivery";
import type { MessageStatus } from "@core/src/features/messaging-connection/domain/message-status";
import { messageStatusOf } from "@core/src/features/messaging-connection/infrastructure/meta/message-status";
import { providerMessageOf, providerPersonOf } from "@core/src/features/messaging-connection/infrastructure/meta/message-mapping";

/** Meta's notices of messages, echoes, history and contacts. None of Meta's field names leaves this folder. */

export type MessageReadings = Readonly<{
  groups: readonly ProviderMessageGroup[]; statuses: readonly MessageStatus[]; answeredSyncs: ProviderDelivery["answeredSyncs"]; unsupported: number; invalid: number;
}>;

/** «History sync is turned off by the business»: the history was answered, and there is none. */
const historyDeclinedCode = 2593109;

const optionalText = z.string().optional();
const items = z.array(z.unknown()).default([]);
const metadataSchema = z.object({ metadata: z.object({ phone_number_id: z.string().max(64).regex(/^\d+$/), display_phone_number: z.string() }) });
const contactSchema = z.object({ user_id: optionalText, wa_id: optionalText, profile: z.object({ username: optionalText }).optional() });
const messagesSchema = z.object({ contacts: items, messages: items });
const statusesSchema = z.object({ statuses: items });
const echoesSchema = z.object({ contacts: items, message_echoes: items });
const senderSchema = z.object({ from: optionalText, from_user_id: optionalText });
const recipientSchema = z.object({ to: optionalText, to_user_id: optionalText });
const historySchema = z.object({ contacts: items, history: items, messages: items });
const chunkSchema = z.object({ errors: z.array(z.object({ code: z.number() })).optional(), threads: items });
const threadSchema = z.object({
  id: optionalText, messages: items,
  context: z.object({ user_id: optionalText, wa_id: optionalText, username: optionalText }).optional(),
});

type Contact = z.output<typeof contactSchema>;
type Reading = ProviderMessageGroup | "unsupported" | "invalid";
type Notice = Readonly<{ externalNumberId: string; businessPhone: string; value: unknown }>;

const digits = (phone: string) => phone.replace(/\D/g, "");

const contactsOf = (values: readonly unknown[]): readonly Contact[] => values.flatMap((value) => {
  const contact = contactSchema.safeParse(value);
  return contact.success ? [contact.data] : [];
});

/** One message with its person, as a group of one: the use case joins the ones of a person. */
function groupOf(
  externalNumberId: string, history: boolean, value: unknown, direction: ProviderMessage["direction"],
  person: ReturnType<typeof providerPersonOf>,
): Reading {
  const message = providerMessageOf(value, direction);
  if (message === "unsupported" || message === "invalid") return message;
  // History adds no line for what Yoyos does not show.
  if (history && message.content.type === "unshown") return "unsupported";
  return person === null ? "invalid" : { externalNumberId, history, person, messages: [message] };
}

function personFrom(contacts: readonly Contact[], externalUserId: string | undefined, phone: string | undefined) {
  const contact = contacts.find(({ user_id }) => user_id === externalUserId);
  return providerPersonOf(externalUserId, phone ?? contact?.wa_id, contact?.profile?.username);
}

function incomingOf({ externalNumberId, value }: Notice): readonly Reading[] {
  const notice = messagesSchema.safeParse(value);
  if (!notice.success) return ["invalid"];
  const contacts = contactsOf(notice.data.contacts);
  return notice.data.messages.map((message) => {
    const sender = senderSchema.safeParse(message);
    if (!sender.success) return "invalid";
    return groupOf(externalNumberId, false, message, "incoming", personFrom(contacts, sender.data.from_user_id, sender.data.from));
  });
}

function echoesOf({ externalNumberId, value }: Notice): readonly Reading[] {
  const notice = echoesSchema.safeParse(value);
  if (!notice.success) return ["invalid"];
  const contacts = contactsOf(notice.data.contacts);
  return notice.data.message_echoes.map((message) => {
    const recipient = recipientSchema.safeParse(message);
    if (!recipient.success) return "invalid";
    return groupOf(externalNumberId, false, message, "outgoing", personFrom(contacts, recipient.data.to_user_id, recipient.data.to));
  });
}

/** A conversation of the history: the thread says who the other person is, and the sender of each message its direction. */
function threadOf({ externalNumberId, businessPhone }: Notice, value: unknown): readonly Reading[] {
  const thread = threadSchema.safeParse(value);
  if (!thread.success) return ["invalid"];
  const { id, context, messages } = thread.data;
  const senders = messages.map((message) => senderSchema.safeParse(message));
  const externalUserId = context?.user_id ?? senders.find((sender) => sender.success && sender.data.from_user_id !== undefined)?.data?.from_user_id;
  const person = providerPersonOf(externalUserId, context?.wa_id ?? id, context?.username);
  return messages.map((message, index) => {
    const sender = senders[index]!;
    if (!sender.success) return "invalid";
    const { from } = sender.data;
    const direction = from !== undefined && digits(from) === digits(businessPhone) ? "outgoing" : "incoming";
    return groupOf(externalNumberId, true, message, direction, person);
  });
}

/**
 * The photos of the history come after it, without their conversation: one the person sent names them; one the business
 * sent does not say to whom, so it cannot be placed.
 */
function historyPhotosOf({ externalNumberId, businessPhone }: Notice, values: readonly unknown[], contacts: readonly Contact[]): readonly Reading[] {
  return values.map((message) => {
    const sender = senderSchema.safeParse(message);
    if (!sender.success) return "invalid";
    const { from, from_user_id } = sender.data;
    if (from !== undefined && digits(from) === digits(businessPhone)) return "unsupported";
    return groupOf(externalNumberId, true, message, "incoming", personFrom(contacts, from_user_id, from));
  });
}

function historyOf(notice: Notice): Readonly<{ readings: readonly Reading[]; declined: boolean }> {
  const parsed = historySchema.safeParse(notice.value);
  if (!parsed.success) return { readings: ["invalid"], declined: false };
  let declined = false;
  const readings = parsed.data.history.flatMap((value): readonly Reading[] => {
    const chunk = chunkSchema.safeParse(value);
    if (!chunk.success) return ["invalid"];
    if (chunk.data.errors?.some(({ code }) => code === historyDeclinedCode)) declined = true;
    return chunk.data.threads.flatMap((thread) => threadOf(notice, thread));
  });
  return { readings: [...readings, ...historyPhotosOf(notice, parsed.data.messages, contactsOf(parsed.data.contacts))], declined };
}

function statusesOf({ externalNumberId, value }: Notice): Readonly<{ statuses: readonly MessageStatus[]; invalid: number }> {
  const notice = statusesSchema.safeParse(value);
  if (!notice.success) return { statuses: [], invalid: 1 };
  const read = notice.data.statuses.map((status) => messageStatusOf(externalNumberId, status));
  return { statuses: read.filter((status) => typeof status !== "string"), invalid: read.filter((status) => status === "invalid").length };
}

function collected(readings: readonly Reading[], answeredSyncs: MessageReadings["answeredSyncs"] = []): MessageReadings {
  return {
    statuses: [],
    groups: readings.filter((reading) => typeof reading !== "string"),
    answeredSyncs,
    unsupported: readings.filter((reading) => reading === "unsupported").length,
    invalid: readings.filter((reading) => reading === "invalid").length,
  };
}

/** `null` for a notice that is not about messages or contacts; its content is not read. */
export function messageReadingsOf(field: string, value: unknown): MessageReadings | null {
  if (field !== "messages" && field !== "smb_message_echoes" && field !== "history" && field !== "smb_app_state_sync") return null;
  const metadata = metadataSchema.safeParse(value);
  if (!metadata.success) return collected(["invalid"]);
  const { phone_number_id: externalNumberId, display_phone_number: businessPhone } = metadata.data.metadata;
  const notice = { externalNumberId, businessPhone, value };
  switch (field) {
    case "messages": {
      const read = collected(incomingOf(notice));
      const { statuses, invalid } = statusesOf(notice);
      return { ...read, statuses, invalid: read.invalid + invalid };
    }
    case "smb_message_echoes": return collected(echoesOf(notice));
    case "history": {
      const { readings, declined } = historyOf(notice);
      return collected(readings, [{ externalNumberId, kind: "history", declined }]);
    }
    // The contacts themselves are not read: their notice only says the request was answered.
    case "smb_app_state_sync": return collected([], [{ externalNumberId, kind: "contacts", declined: false }]);
  }
}
