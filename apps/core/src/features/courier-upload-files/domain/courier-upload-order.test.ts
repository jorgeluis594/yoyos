import { describe, expect, test } from "vitest";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { toCourierUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-order";

const miraflores = { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" };
const arequipa = { country: "PE", districtCode: "040101", district: "Arequipa", province: "Arequipa", department: "Arequipa" };
const document = { kind: "document", documentType: "national_id", document: "45678912" };
const recipient = { name: "Juan Pérez Rojas", phone: "987654321", identity: document };
const order = (patch: object) => ({ buyer: { contactId: null, name: "Comprador", phone: "911111111" }, scheduledDispatchDate: "2026-12-10", delivery: null, ...patch }) as unknown as OrderAggregate;

describe("toCourierUploadOrder", () => {
  test("maps a home order to a home destination with the instructions as reference and the destination location", () => {
    const result = toCourierUploadOrder(order({ delivery: { method: "home", recipient, destination: { ...miraflores, address: "Av. Arequipa 123", instructions: "Puerta azul" } } }));
    expect(result).toEqual({
      recipient: { name: "Juan Pérez Rojas", phone: "987654321", document: "45678912" },
      destination: { kind: "home", address: "Av. Arequipa 123", reference: "Puerta azul", district: "Miraflores", province: "Lima", department: "Lima" },
      scheduledDispatchDate: "2026-12-10",
    });
  });

  test("maps an agency order to the agency name with the agency location, not the buyer's district", () => {
    const result = toCourierUploadOrder(order({ delivery: { method: "agency", recipient, destination: miraflores,
      courier: { id: "c", name: "Shalom" }, agency: { id: "a", name: "Shalom Arequipa Centro", address: "Calle 1", location: arequipa } } }));
    expect(result.destination).toEqual({ kind: "agency", agencyName: "Shalom Arequipa Centro", district: "Arequipa", province: "Arequipa", department: "Arequipa" });
  });

  test("maps a pickup order to no destination", () => {
    const result = toCourierUploadOrder(order({ delivery: { method: "store", recipient, pickupPoint: {}, settingsVersion: 1 } }));
    expect(result.destination).toEqual({ kind: "none" });
    expect(result.recipient.name).toBe("Juan Pérez Rojas");
  });

  test("uses the buyer name and phone without document when the order has no delivery", () => {
    expect(toCourierUploadOrder(order({}))).toEqual({
      recipient: { name: "Comprador", phone: "911111111", document: null }, destination: { kind: "none" }, scheduledDispatchDate: "2026-12-10",
    });
    expect(toCourierUploadOrder(order({ buyer: null })).recipient).toEqual({ name: null, phone: null, document: null });
  });

  test("leaves the document empty when the recipient has no document", () => {
    const result = toCourierUploadOrder(order({ delivery: { method: "store", recipient: { ...recipient, identity: { kind: "absent" } }, pickupPoint: {}, settingsVersion: 1 } }));
    expect(result.recipient.document).toBeNull();
  });
});
