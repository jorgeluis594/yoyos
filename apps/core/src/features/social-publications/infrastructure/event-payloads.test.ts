import { expect, test } from "vitest";
import { parseSocialAccountImportRequested } from "@core/src/features/social-publications/infrastructure/event-payloads";

const companyId = "11111111-1111-4111-8111-111111111111";
const connectionId = "22222222-2222-4222-8222-222222222222";

test("an import request carries exactly the company and the connection", () => {
  expect(parseSocialAccountImportRequested({ companyId, connectionId })).toEqual({ success: true, data: { companyId, connectionId } });
});

test("an import request with an extra field, a missing field or a bad id is an invalid event", () => {
  for (const input of [{ companyId, connectionId, extra: 1 }, { companyId }, { companyId, connectionId: "x" }, null]) {
    expect(parseSocialAccountImportRequested(input)).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
  }
});
