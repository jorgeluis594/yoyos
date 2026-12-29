import { expect, test, vi } from "vitest";
import { deleteCompanyJobs } from "@core/src/shared/events/infrastructure/company-jobs";
import { log } from "@core/src/shared/infrastructure/logger";

const { cause } = vi.hoisted(() => ({ cause: new Error("down") }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ systemPrisma: { $queryRaw: () => Promise.reject(cause) } }));

test("a rejected query answers that the bus is unavailable and logs the cause", async () => {
  const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);

  expect(await deleteCompanyJobs("company-a")).toMatchObject({ success: false, error: { code: "EVENT_BUS_UNAVAILABLE" } });
  expect(warn).toHaveBeenCalledWith({ event: "company_jobs_deletion_failed", companyId: "company-a", err: cause }, "company_jobs_deletion_failed");
  warn.mockRestore();
});
