import { expect, test } from "vitest";
import { customerRevision, parseCustomerRevision } from "@core/src/features/customers/domain/customer-revision";
import type { Customer, CustomerId, CustomerName, DocumentNumber, PhoneNumber } from "@core/src/features/customers/domain/customer";

const carla: Customer = {
  id: "00000000-0000-4000-8000-0000000000c1" as CustomerId, name: "Carla Ríos" as CustomerName, phone: "+51977909427" as PhoneNumber,
  document: { type: "national_id", number: "45678912" as DocumentNumber }, lastDelivery: null, lastBilling: null, favoritePaymentMethodId: null,
};

test("gives the same revision for the same name, phone and document", () => {
  const first = customerRevision(carla);
  expect(customerRevision({ ...carla })).toBe(first);
  expect(parseCustomerRevision(first)).toEqual({ success: true, data: first });
});

test("changes the revision when the phone changes", () => {
  expect(customerRevision({ ...carla, phone: "+51988114567" as PhoneNumber })).not.toBe(customerRevision(carla));
  expect(customerRevision({ ...carla, phone: null })).not.toBe(customerRevision(carla));
});

test("ignores last delivery and last billing in the revision", () => {
  const moved = { ...carla, lastDelivery: { districtCode: "150122", address: "Av. Larco 123" },
    lastBilling: { documentType: "tax_id" as const, number: "20601234567", name: "Comercial Kira S.A.C.", address: null } };
  expect(customerRevision(moved)).toBe(customerRevision(carla));
});

test("refuses a revision that is not a SHA-256 in base64url", () => {
  expect(parseCustomerRevision("short")).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(parseCustomerRevision(7)).toMatchObject({ success: false });
});
