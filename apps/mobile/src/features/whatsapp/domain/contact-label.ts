import type { ContactData } from "@mobile/features/whatsapp/domain/identity";

/** How a conversation is named: the customer name, else the number, else the username, else the abbreviated identifier. */
export type ContactLabel =
  | Readonly<{ kind: "name"; name: string; secondary: string | null }>
  | Readonly<{ kind: "phone"; phone: string; username: string | null }>
  | Readonly<{ kind: "username"; username: string }>
  | Readonly<{ kind: "identifier"; text: string }>;

/** The contract stores usernames without «@»; they are shown with it, as the order views do. */
const atUsername = (username: string | null) => username === null ? null : `@${username}`;

/** `identifier` is the abbreviated chat id shown when nothing else is known. A nameless customer arrives as `customerName: null`. */
export function contactLabelOf(input: Readonly<{ customerName: string | null; contact: ContactData; identifier: string }>): ContactLabel {
  const { customerName, identifier } = input;
  const contact = { phone: input.contact.phone, username: atUsername(input.contact.username) };
  if (customerName !== null && customerName !== "") return { kind: "name", name: customerName, secondary: contact.phone ?? contact.username };
  if (contact.phone !== null) return { kind: "phone", phone: contact.phone, username: contact.username };
  if (contact.username !== null) return { kind: "username", username: contact.username };
  return { kind: "identifier", text: identifier };
}
