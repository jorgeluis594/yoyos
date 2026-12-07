import { expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ prisma: { $queryRaw: queryRaw }, getCompanyId: () => "00000000-0000-4000-8000-000000000001",
  inActiveTransaction: () => true, systemPrisma: {}, requireActiveTransaction: () => undefined }));

import { findEligibleReportsByTotal } from "@core/src/features/orders/infrastructure/order-repository";

const row = (n: number, overrides: Record<string, unknown> = {}) => ({ paymentId: `00000000-0000-4000-8000-00000000020${n}`, orderId: `00000000-0000-4000-8000-00000000010${n}`,
  createdAt: new Date("2026-12-07T10:30:00Z"), total: "25.00", currency: "PEN", ...overrides });

test("skips an unparseable eligible-report row and logs ids only instead of failing the read", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  queryRaw.mockResolvedValueOnce([row(1), row(2, { total: "not-a-number", secret: "Lucía" }), row(3, { currency: "XXX" })]);
  try {
    const found = await findEligibleReportsByTotal({ amount: 25, currency: "PEN" });
    expect(found).toMatchObject({ success: true, data: [{ paymentId: row(1).paymentId, orderId: row(1).orderId }] });
    expect(error).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "wallet_match_report_invalid", orderId: row(2).orderId, paymentId: row(2).paymentId }), expect.any(String));
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/Lucía|not-a-number/);
  } finally { error.mockRestore(); }
});
