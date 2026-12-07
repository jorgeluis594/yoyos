import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { deleteExpiredWalletPayments } from "@core/src/features/wallet-payments/application/delete-expired-wallet-payments";
import type { CompanyId } from "@core/src/features/wallet-payments/domain/wallet-payment";

const cutoff = new Date("2026-12-07T10:00:00Z");
const a = "company-a" as CompanyId;
const b = "company-b" as CompanyId;

test("deletes expired read payments of every company in batches until a short batch", async () => {
  const batches: Record<string, number[]> = { "company-a": [500, 500, 20], "company-b": [3] };
  const deleteExpiredBatch = vi.fn(async (company: CompanyId) => ok(batches[company].shift() ?? 0));
  const result = await deleteExpiredWalletPayments({ cutoff, batchSize: 500 }, { listCompaniesWithExpired: async () => ok([a, b]), deleteExpiredBatch });
  expect(result).toEqual(ok({ deleted: 1023, companies: 2, failedCompanies: 0 }));
  expect(deleteExpiredBatch).toHaveBeenCalledWith(a, cutoff, 500);
  expect(deleteExpiredBatch).toHaveBeenCalledTimes(4);
});

test("keeps deleting other companies when one company fails and reports the failure", async () => {
  const deleteExpiredBatch = vi.fn(async (company: CompanyId) => company === a ? err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) : ok(7));
  const result = await deleteExpiredWalletPayments({ cutoff, batchSize: 500 }, { listCompaniesWithExpired: async () => ok([a, b]), deleteExpiredBatch });
  expect(result).toEqual(ok({ deleted: 7, companies: 2, failedCompanies: 1 }));
});

test("fails when the listing fails", async () => {
  const result = await deleteExpiredWalletPayments({ cutoff, batchSize: 500 }, { listCompaniesWithExpired: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }),
    deleteExpiredBatch: vi.fn() });
  expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
