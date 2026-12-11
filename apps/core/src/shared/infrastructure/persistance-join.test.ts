import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { joinActiveTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const companyId = "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002";

test("joinActiveTransaction refuses to run outside an active transaction of the company", () => {
  let ran = false;
  const work = async () => { ran = true; return ok(undefined); };
  expect(() => joinActiveTransaction(companyId, work)).toThrow("An active transaction for this company is required");
  expect(() => withTenantIsolation(companyId, () => joinActiveTransaction(companyId, work))).toThrow("An active transaction for this company is required");
  expect(ran).toBe(false);
});
