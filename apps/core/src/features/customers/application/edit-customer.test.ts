import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { editCustomer, type EditCustomerDeps } from "@core/src/features/customers/application/edit-customer";
import { customerRevision } from "@core/src/features/customers/domain/customer-revision";
import type { Candidates, Customer, CustomerDocument, CustomerId, CustomerName, PhoneNumber } from "@core/src/features/customers/domain/customer";

const id = "00000000-0000-4000-8000-0000000000c1" as CustomerId;
const access = { companyId: "company", userId: "seller" };
const dni = (number: string) => ({ type: "national_id", number }) as CustomerDocument;
const carla: Customer = { id, name: "Carla Rios" as CustomerName, phone: "+51977909427" as PhoneNumber, document: dni("45678921"), lastDelivery: null,
  lastBilling: { documentType: "national_id", number: "45678921", name: "Carla Rios", address: null }, favoritePaymentMethodId: null };
const revision = customerRevision(carla);

function deps(overrides: Partial<EditCustomerDeps> = {}, candidates: Partial<Candidates> = {}) {
  const calls: string[] = [];
  const value: EditCustomerDeps = {
    transaction: async (work) => { calls.push("transaction"); return work(); },
    lockIdentity: vi.fn(async () => { calls.push("lock"); return ok(null); }),
    loadCandidates: vi.fn(async () => { calls.push("load"); return ok({ current: carla, byPhone: null, byDocument: null, ...candidates }); }),
    updateCustomer: vi.fn(async (_id, change) => { calls.push("update"); return ok({ ...carla, ...change, lastBilling: change.lastBilling === undefined ? carla.lastBilling : change.lastBilling } as Customer); }),
    report: vi.fn(),
    ...overrides,
  };
  return { value, calls };
}

test("refuses removing both identifiers before taking the identity lock", async () => {
  const { value, calls } = deps();
  const result = await editCustomer({ customerId: id, revision, phone: null, document: null }, access, value);
  expect(result).toMatchObject({ success: false, error: { code: "IDENTIFIER_REQUIRED" } });
  expect(calls).toEqual([]);
  expect(value.report).toHaveBeenCalledWith(expect.objectContaining({ kind: "refused", errorCode: "IDENTIFIER_REQUIRED" }));
});

test("refuses a stale revision returning the current customer", async () => {
  const { value } = deps();
  const moved = await editCustomer({ customerId: id, revision: customerRevision({ ...carla, phone: "+51900000000" as PhoneNumber }), name: "Carla Ríos" as CustomerName }, access, value);
  expect(moved).toMatchObject({ success: false, error: { code: "CUSTOMER_CHANGED", current: carla, revision } });
  expect(value.updateCustomer).not.toHaveBeenCalled();
});

test("returns the customer without writing when nothing changed", async () => {
  const { value } = deps();
  const result = await editCustomer({ customerId: id, revision, name: carla.name as CustomerName, phone: carla.phone }, access, value);
  expect(result).toEqual({ success: true, data: { customer: carla, revision, written: [], billingFollowed: false } });
  expect(value.updateCustomer).not.toHaveBeenCalled();
});

test("writes the change and the following billing in one update", async () => {
  const { value, calls } = deps();
  const result = await editCustomer({ customerId: id, revision, name: "Carla Ríos" as CustomerName, document: dni("45678912") }, access, value);
  expect(value.updateCustomer).toHaveBeenCalledTimes(1);
  expect(value.updateCustomer).toHaveBeenCalledWith(id, { name: "Carla Ríos", document: dni("45678912"),
    lastBilling: { documentType: "national_id", number: "45678912", name: "Carla Ríos", address: null } }, { billingRead: carla.lastBilling });
  expect(result).toMatchObject({ success: true, data: { written: ["name", "document"], billingFollowed: true, customer: { name: "Carla Ríos" } } });
  expect(calls).toEqual(["transaction", "lock", "load", "update"]);
  expect(value.report).toHaveBeenCalledWith(expect.objectContaining({ kind: "edited", written: ["name", "document"], billingFollowed: true }));
});

test("answers not found when the customer disappeared", async () => {
  const { value } = deps({}, { current: null });
  expect(await editCustomer({ customerId: id, revision, name: "Carla Ríos" as CustomerName }, access, value)).toMatchObject({ success: false, error: { code: "CUSTOMER_NOT_FOUND" } });
  const { value: unnamed } = deps({}, { current: { ...carla, name: null } });
  expect(await editCustomer({ customerId: id, revision, name: "Carla Ríos" as CustomerName }, access, unnamed)).toMatchObject({ success: false, error: { code: "CUSTOMER_NOT_FOUND" } });
});
