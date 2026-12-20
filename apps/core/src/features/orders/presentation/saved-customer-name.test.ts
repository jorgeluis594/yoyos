import { expect, test } from "vitest";
import type { TFunction } from "i18next";
import { savedCustomerCardName, savedCustomerName } from "@core/src/features/orders/presentation/saved-customer-name";

const t = ((key: string) => key) as unknown as TFunction;
const contact = { phone: "+51987654321", username: "carla.rios" };
const order = (buyer: { name: string | null; phone: string | null } | null, buyerContact: { phone: string | null; username: string | null } | null, source: "whatsapp" | "manual" = "whatsapp") =>
  ({ buyer: buyer && { contactId: null, ...buyer }, buyerContact, source });

test("the saved header shows the buyer name, the contact number or the username in that order", () => {
  expect(savedCustomerName(order({ name: "Carla Ríos", phone: "+51988111222" }, contact), t)).toBe("Carla Ríos");
  expect(savedCustomerName(order({ name: null, phone: null }, contact), t)).toBe("+51 987 654 321");
  expect(savedCustomerName(order({ name: null, phone: null }, { phone: null, username: "carla.rios" }), t)).toBe("@carla.rios");
});

test("the saved header keeps today's texts when there is nothing to show", () => {
  expect(savedCustomerName(order({ name: null, phone: null }, null), t)).toBe("orderSaved.header.whatsappCustomer");
  expect(savedCustomerName(order(null, null, "manual"), t)).toBe("orderSaved.header.generalPublic");
});

test("the saved Cliente card shows a phone-only buyer phone once", () => {
  const phoneOnly = order({ name: null, phone: "+51977000111" }, contact);
  expect(savedCustomerName(phoneOnly, t)).toBe("+51 977 000 111");
  expect(savedCustomerCardName(phoneOnly, t)).toBe("orderSaved.header.whatsappCustomer");
  expect(savedCustomerCardName(order({ name: null, phone: null }, contact), t)).toBe("+51 987 654 321");
});
