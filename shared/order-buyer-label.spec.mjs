import { expect, test } from "vitest";
import { orderBuyerLabel } from "@shared/order-buyer-label";

const contact = { phone: "+51987654321", username: "carla.rios" };

test("orderBuyerLabel prefers the buyer name, then the buyer phone, then the contact number, then the username", () => {
  expect(orderBuyerLabel({ name: " Carla Ríos ", phone: "+51988111222" }, contact)).toEqual({ kind: "name", name: "Carla Ríos" });
  expect(orderBuyerLabel({ name: null, phone: "+51988111222" }, contact)).toEqual({ kind: "phone", phone: "+51988111222" });
  expect(orderBuyerLabel({ name: null, phone: null }, contact)).toEqual({ kind: "phone", phone: "+51987654321" });
  expect(orderBuyerLabel(null, { phone: null, username: "carla.rios" })).toEqual({ kind: "username", username: "carla.rios" });
});

test("orderBuyerLabel shows the buyer phone and not the contact number when the buyer data has only a phone", () => {
  expect(orderBuyerLabel({ name: null, phone: "+51977000111" }, contact)).toEqual({ kind: "phone", phone: "+51977000111" });
});

test("orderBuyerLabel is none when the four are missing", () => {
  expect(orderBuyerLabel(null, null)).toEqual({ kind: "none" });
  expect(orderBuyerLabel({ name: " ", phone: "" }, { phone: null, username: null })).toEqual({ kind: "none" });
});
