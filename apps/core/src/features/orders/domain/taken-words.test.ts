import { expect, test } from "vitest";
import { takenDataOf, type TakenWords } from "@core/src/features/orders/domain/taken-words";
import { maskPersonalData } from "@core/src/features/orders/domain/reader/masking";

const nothing: TakenWords = { buyerName: null, recipientName: null, recipientPhone: null, phone: null, document: null, address: null, district: null,
  province: null, agency: null, method: null, methodWords: null };

test("a value whose words the buyer did not write is dropped", () => {
  const data = takenDataOf({ ...nothing, buyerName: "Carla Rojas", district: "Surco", address: "Av. Lima 120", method: "home", methodWords: "a mi casa" },
    ["soy carla rojas, envíen a mi casa en surco"]);
  expect(data).toMatchObject({ buyerName: "Carla Rojas", place: { district: "Surco", province: null }, address: null, method: "home" });
});

test("phone and document are parsed as the checkout does", () => {
  const data = takenDataOf({ ...nothing, phone: "987 654 321", document: "45678912", recipientPhone: "12" }, ["mi cel 987 654 321, dni 45678912, 12"]);
  expect(data).toMatchObject({ phone: "+51987654321", document: "45678912", recipient: null });
});

test("every data word is hidden from a text, whatever its case or accents", () => {
  expect(maskPersonalData("Soy José Pérez de Surco, mañana", [], ["jose perez", "Surco", "Ana"])).toBe("Soy [dato] de [dato], mañana");
});

test("data written on several lines is kept, without the line break mark", () => {
  const data = takenDataOf({ ...nothing, buyerName: "Carla⏎Rojas", phone: "987⏎654 321", address: "Av. Lima 123⏎Dpto 4" },
    ["soy Carla\nRojas\nAv. Lima 123\nDpto 4\n987\n654 321"]);
  expect(data).toMatchObject({ buyerName: "Carla Rojas", phone: "+51987654321", address: "Av. Lima 123 Dpto 4" });
});
