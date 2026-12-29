import { afterEach, expect, test, vi } from "vitest";
import { deleteCompanyJobs } from "@core/src/shared/events/infrastructure/company-jobs";
import { log } from "@core/src/shared/infrastructure/logger";

const { cause, created } = vi.hoisted(() => ({ cause: new Error("down"), created: vi.fn() }));
vi.mock("pg", async () => ({ default: { Client: class extends (await import("node:events")).EventEmitter {
  constructor(options: unknown) { super(); created(options); }
  connect = async () => undefined;
  // As pg does when the connection drops: the client emits `error` and the query rejects.
  query = async () => { this.emit("error", new Error("Connection terminated unexpectedly")); throw cause; };
  end = async () => undefined;
} } }));

afterEach(() => { vi.unstubAllEnvs(); created.mockClear(); });

test("a rejected query answers that the bus is unavailable and logs the cause", async () => {
  const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);

  expect(await deleteCompanyJobs("company-a")).toMatchObject({ success: false, error: { code: "EVENT_BUS_UNAVAILABLE" } });
  expect(warn).toHaveBeenCalledWith({ event: "company_jobs_deletion_failed", companyId: "company-a", err: cause }, "company_jobs_deletion_failed");
  warn.mockRestore();
});

test("reaches the jobs where the event bus stores them", async () => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
  vi.stubEnv("DATABASE_URL", "postgresql://app/yoyos");
  vi.stubEnv("EVENT_BUS_DATABASE_URL", "postgresql://jobs/yoyos");

  await deleteCompanyJobs("company-a");

  expect(created).toHaveBeenCalledWith({ connectionString: "postgresql://jobs/yoyos", connectionTimeoutMillis: 5_000 });
});
