import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { deleteExpiredScreenshotCases } from "@core/src/features/orders/application/delete-expired-screenshot-cases";
import type { CompanyId } from "@core/src/features/orders/domain/order";

const cutoff = new Date("2026-12-10T09:00:00Z");
const [a, b] = ["company-a", "company-b"] as CompanyId[];
const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });

test("keeps deleting a company's batches until one comes back short", async () => {
  let left = 1200;
  const result = await deleteExpiredScreenshotCases({ cutoff, batchSize: 500 }, {
    listCompaniesWithExpiredScreenshotCases: async () => ok([a]),
    deleteExpiredScreenshotCases: async (_company, _cutoff, limit) => { const batch = Math.min(left, limit); left -= batch; return ok(batch); },
  });
  expect(result).toEqual(ok({ companies: 1, deleted: 1200, failedCompanies: 0 }));
});

test("continues with the next company when one fails, and fails only when the listing fails", async () => {
  expect(await deleteExpiredScreenshotCases({ cutoff, batchSize: 500 }, {
    listCompaniesWithExpiredScreenshotCases: async () => ok([a, b]),
    deleteExpiredScreenshotCases: async (companyId) => companyId === a ? failure : ok(1),
  })).toEqual(ok({ companies: 2, deleted: 1, failedCompanies: 1 }));
  expect(await deleteExpiredScreenshotCases({ cutoff, batchSize: 500 }, {
    listCompaniesWithExpiredScreenshotCases: async () => failure,
    deleteExpiredScreenshotCases: async () => { throw new Error("must not delete"); },
  })).toEqual(failure);
});
