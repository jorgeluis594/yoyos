import { contactLabelOf } from "@mobile/features/whatsapp/domain/contact-label";

const identifier = "…0228";

test("labels a contact by customer name with its number beside it", () => {
  expect(contactLabelOf({ customerName: "Lucía Paredes", contact: { phone: "+51987000114", username: "@lucia.pt" }, identifier }))
    .toEqual({ kind: "name", name: "Lucía Paredes", secondary: "+51987000114" });
});

test("labels a named contact by its username when it has no number, and by the name alone when it has neither", () => {
  expect(contactLabelOf({ customerName: "Milagros Quispe", contact: { phone: null, username: "@mili_store.aqp" }, identifier }))
    .toEqual({ kind: "name", name: "Milagros Quispe", secondary: "@mili_store.aqp" });
  expect(contactLabelOf({ customerName: "Milagros Quispe", contact: { phone: null, username: null }, identifier }))
    .toEqual({ kind: "name", name: "Milagros Quispe", secondary: null });
});

test("labels a contact without name by number with username under it", () => {
  expect(contactLabelOf({ customerName: null, contact: { phone: "+51987000114", username: "@lucia.pt" }, identifier }))
    .toEqual({ kind: "phone", phone: "+51987000114", username: "@lucia.pt" });
});

test("labels a contact without name or number by username alone", () => {
  expect(contactLabelOf({ customerName: null, contact: { phone: null, username: "@carla.rios" }, identifier })).toEqual({ kind: "username", username: "@carla.rios" });
});

test("labels a contact by abbreviated identifier when nothing is known", () => {
  expect(contactLabelOf({ customerName: null, contact: { phone: null, username: null }, identifier })).toEqual({ kind: "identifier", text: identifier });
});
