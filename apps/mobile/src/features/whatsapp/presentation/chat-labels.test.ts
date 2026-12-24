import { contactLabelOf } from "@mobile/features/whatsapp/domain/contact-label";
import { abbreviateLid, headerLabel, messagePreview, rowLabel, spokenLabel } from "@mobile/features/whatsapp/presentation/chat-labels";

const identifier = "…0228";
const named = contactLabelOf({ customerName: "Lucía Paredes", contact: { phone: "+51987000114", username: "lucia.pt" }, identifier });
const phoneOnly = contactLabelOf({ customerName: null, contact: { phone: "+51987000114", username: "lucia.pt" }, identifier });

test("abbreviates a LID to its last four digits", () => {
  expect(abbreviateLid("51987650228@lid")).toBe("…0228");
  expect(abbreviateLid("123@lid")).toBe("123");
});

test("the row shows the name with the number small beside it, and a number or username alone", () => {
  expect(rowLabel(named)).toEqual({ title: "Lucía Paredes", secondary: "+51 987 000 114" });
  expect(rowLabel(phoneOnly)).toEqual({ title: "+51 987 000 114", secondary: null });
  expect(rowLabel(contactLabelOf({ customerName: "Milagros", contact: { phone: null, username: "mili_store.aqp" }, identifier })))
    .toEqual({ title: "Milagros", secondary: "@mili_store.aqp" });
  expect(rowLabel(contactLabelOf({ customerName: null, contact: { phone: null, username: null }, identifier }))).toEqual({ title: identifier, secondary: null });
});

test("the header shows the number with the username under it when there is no name", () => {
  expect(headerLabel(phoneOnly)).toEqual({ title: "+51 987 000 114", subtitle: "@lucia.pt" });
  expect(headerLabel(named)).toEqual({ title: "Lucía Paredes", subtitle: "+51 987 000 114" });
});

test("a number that is not recognized is shown as received", () => {
  expect(rowLabel(contactLabelOf({ customerName: null, contact: { phone: "+999", username: null }, identifier })).title).toBe("+999");
});

test("a screen reader reads the contact with its number grouped", () => {
  expect(spokenLabel(named)).toBe("Lucía Paredes, +51 987 000 114");
});

describe("message preview", () => {
  const t = (key: string, options?: Record<string, string>) =>
    ({ whatsappImage: "Imagen", whatsappImageSpoken: `Imagen: ${options?.text}`, whatsappSentPreview: `Tú: ${options?.text}` })[key] ?? key;
  const last = (overrides = {}) => ({ preview: "hola", type: "text" as const, sentAt: null, direction: "incoming" as const, send: { kind: "sent" as const }, ...overrides });

  test("shows the text, «Tú:» for the seller's own and an icon with caption or «Imagen» for images", () => {
    expect(messagePreview(last(), t as never)).toEqual({ text: "hola", spoken: "hola", image: false, failed: false });
    expect(messagePreview(last({ direction: "outgoing", send: { kind: "sent" } }), t as never).text).toBe("Tú: hola");
    expect(messagePreview(last({ type: "image", preview: "¿En negro?" }), t as never)).toEqual({ text: "¿En negro?", spoken: "Imagen: ¿En negro?", image: true, failed: false });
    expect(messagePreview(last({ type: "image", preview: null }), t as never)).toEqual({ text: "Imagen", spoken: "Imagen", image: true, failed: false });
  });
});
