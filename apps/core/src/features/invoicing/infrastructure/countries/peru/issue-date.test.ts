import { expect, test } from "vitest";
import { issueDateOf } from "@core/src/features/invoicing/infrastructure/countries/peru/issue-date";

test("dates the document in Lima time, five hours behind UTC", () => {
  expect(issueDateOf(new Date("2026-12-01T03:30:00Z"))).toBe("2026-11-30");
  expect(issueDateOf(new Date("2026-12-01T05:00:00Z"))).toBe("2026-12-01");
});
