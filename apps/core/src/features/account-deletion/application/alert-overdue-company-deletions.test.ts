import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { alertOverdueCompanyDeletions, type AlertOverdueCompanyDeletionsDeps } from "@core/src/features/account-deletion/application/alert-overdue-company-deletions";
import { createNotifyOverdueDeletions } from "@core/src/features/account-deletion/infrastructure/emails/overdue-deletion-email";

const now = new Date("2026-12-10T14:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

function deps(overrides: Partial<AlertOverdueCompanyDeletionsDeps> = {}) {
  return {
    listMarkedCompanies: async () => ok([{ companyId: "old-company", requestedAt: daysAgo(4) }, { companyId: "recent-company", requestedAt: daysAgo(1) }]),
    notify: null, reportUnconfigured: vi.fn(), log: { error: vi.fn() }, clock: () => now,
    ...overrides,
  } satisfies AlertOverdueCompanyDeletionsDeps;
}

test("alerts only for companies marked longer than the limit, without their name", async () => {
  const sendEmail = vi.fn(async () => ok({ providerId: "email" }));
  const run = deps({ notify: createNotifyOverdueDeletions(sendEmail as never, "founder@example.test") });

  expect(await alertOverdueCompanyDeletions(run)).toEqual(ok({ overdue: 1 }));
  expect(sendEmail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    to: "founder@example.test", idempotencyKey: "company-deletion-overdue-2026-12-10", text: expect.stringContaining("old-company"),
  }));
  expect(JSON.stringify(sendEmail.mock.calls)).not.toContain("recent-company");
  expect(run.log.error).toHaveBeenCalledExactlyOnceWith({ event: "company_deletion_overdue", companyId: "old-company", markedDays: 4 }, "company_deletion_overdue");
});

test("says what is missing when there is nobody to tell", async () => {
  const run = deps();

  expect(await alertOverdueCompanyDeletions(run)).toMatchObject({ success: false, error: { code: "ALERT_NOT_SENT" } });
  expect(run.reportUnconfigured).toHaveBeenCalledOnce();
});

test("sends nothing when no company is overdue", async () => {
  const notify = vi.fn(async () => ok(null));
  expect(await alertOverdueCompanyDeletions(deps({ notify, listMarkedCompanies: async () => ok([]) }))).toEqual(ok({ overdue: 0 }));
  expect(notify).not.toHaveBeenCalled();
});
