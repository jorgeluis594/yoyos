import { formatPhone } from "@mobile/features/customers/ui-composition";
import type { ContactLabel } from "@mobile/features/whatsapp/domain/contact-label";
import type { ConversationSummary } from "@mobile/features/whatsapp/domain/stored-message";

/** The library gives neither push name nor phone in v1, so a chat without data is shown by an abbreviated LID. */
export function abbreviateLid(chatId: string): string {
  const digits = chatId.split("@")[0] ?? chatId;
  return digits.length <= 4 ? digits : `…${digits.slice(-4)}`;
}

/** Number as the order views write it; a username goes through untouched. */
const shown = (value: string) => formatPhone(value);

/** The list row: the main text and the small text beside it. */
export function rowLabel(label: ContactLabel): Readonly<{ title: string; secondary: string | null }> {
  switch (label.kind) {
    case "name": return { title: label.name, secondary: label.secondary === null ? null : shown(label.secondary) };
    case "phone": return { title: shown(label.phone), secondary: null };
    case "username": return { title: label.username, secondary: null };
    case "identifier": return { title: label.text, secondary: null };
  }
}

/** The chat header: the main text and the line under it. */
export function headerLabel(label: ContactLabel): Readonly<{ title: string; subtitle: string | null }> {
  switch (label.kind) {
    case "name": return { title: label.name, subtitle: label.secondary === null ? null : shown(label.secondary) };
    case "phone": return { title: shown(label.phone), subtitle: label.username };
    case "username": return { title: label.username, subtitle: null };
    case "identifier": return { title: label.text, subtitle: null };
  }
}

/** What a screen reader says for the contact: «Lucía Paredes, +51 987 000 114». */
export function spokenLabel(label: ContactLabel): string {
  const { title, subtitle } = headerLabel(label);
  return subtitle === null ? title : `${title}, ${subtitle}`;
}

type Translate = (key: "whatsappReplyPreview" | "whatsappImage" | "whatsappImageSpoken" | "whatsappSentPreview" | "whatsappNotSentPreview" | "whatsappUnconfirmedPreview", options?: Record<string, string>) => string;

/**
 * The latest message in one line: «Tú: …» for the seller's own, an icon (shown by the row) for images. A failed one says only
 * what is known: that it was not sent, or that it could not be confirmed.
 */
export function messagePreview(last: ConversationSummary["lastMessage"], t: Translate, reply?: Readonly<{ text: string; at: Date }>): Readonly<{ text: string; spoken: string; image: boolean; failed: boolean }> {
  // Yoyos' reply is the latest thing said in the chat when it is not earlier than the last message.
  if (reply && last.sentAt !== null && reply.at.getTime() >= last.sentAt.getTime()) {
    const text = t("whatsappReplyPreview", { text: reply.text });
    return { text, spoken: text, image: false, failed: false };
  }
  const caption = last.preview === null || last.preview === "" ? null : last.preview;
  const text = caption ?? (last.type === "image" ? t("whatsappImage") : "");
  const spokenBody = last.type === "image" && caption !== null ? t("whatsappImageSpoken", { text: caption }) : text;
  const out = (body: string) => {
    if (last.send.kind === "failed") return t(last.send.failure === "in_doubt" ? "whatsappUnconfirmedPreview" : "whatsappNotSentPreview", { text: body });
    return last.direction === "outgoing" ? t("whatsappSentPreview", { text: body }) : body;
  };
  return { text: out(text), spoken: out(spokenBody), image: last.type === "image", failed: last.send.kind === "failed" };
}
