import { expect, test } from "vitest";
import { parseCompanyCreated } from "@core/src/features/companies/infrastructure/event-payloads";

const companyId = "123e4567-e89b-42d3-a456-426614174000";

test("rejects a company_created payload with extra or missing fields", () => {
  expect(parseCompanyCreated({ companyId })).toMatchObject({ success: true, data: { companyId } });
  expect(parseCompanyCreated({})).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
  expect(parseCompanyCreated({ companyId, name: "Tienda" })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
  expect(parseCompanyCreated({ companyId: "not-a-uuid" })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});
