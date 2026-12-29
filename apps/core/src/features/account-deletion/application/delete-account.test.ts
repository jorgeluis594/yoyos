import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { Member } from "@core/src/features/team/domain/team-change";
import { deleteAccount, type DeleteAccountDependencies } from "@core/src/features/account-deletion/application/delete-account";
import { createFixedWindowLimiter } from "@core/src/shared/infrastructure/fixed-window-limiter";

const companyId = "00000000-0000-4000-8000-000000000001" as CompanyId;
const userId = "rosa" as UserId;
const member = (id: string, role: Member["role"]): Member => ({ id: id as UserId, name: id, email: `${id}@example.test`, role, active: true });

function fakes(overrides: Partial<DeleteAccountDependencies> = {}) {
  return {
    takeAttempt: () => true,
    checkPassword: vi.fn(async () => ok(true)),
    findAccount: vi.fn(async () => ok({ email: "rosa@example.test", emailVerified: true, companyId })),
    deleteLooseAccount: vi.fn(async () => ok(true)),
    transaction: (_companyId, work) => work(),
    lockCompany: vi.fn(async () => ok({ name: "Kira Store", closing: false })),
    findMembers: vi.fn(async () => ok([member("rosa", "admin"), member("luis", "seller")])),
    eraseAccounts: vi.fn(async () => ok(null)),
    removePersonName: vi.fn(async () => ok(null)),
    closeCompany: vi.fn(async () => ok(null)),
    clock: () => new Date("2026-12-28T12:00:00Z"),
    ...overrides,
  } satisfies DeleteAccountDependencies;
}

const nothingWritten = (deps: ReturnType<typeof fakes>) => {
  expect(deps.eraseAccounts).not.toHaveBeenCalled();
  expect(deps.closeCompany).not.toHaveBeenCalled();
  expect(deps.removePersonName).not.toHaveBeenCalled();
  expect(deps.deleteLooseAccount).not.toHaveBeenCalled();
};

test("the only active administrator erases every account and closes the business", async () => {
  const deps = fakes();
  const result = await deleteAccount({ password: "secret", scope: "company" }, { userId }, deps);
  expect(result).toEqual(ok({ deleted: "company", companyId, accounts: 2 }));
  expect(deps.eraseAccounts).toHaveBeenCalledWith(companyId, ["rosa", "luis"], new Date("2026-12-28T12:00:00Z"));
  expect(deps.closeCompany).toHaveBeenCalled();
  expect(deps.lockCompany).toHaveBeenCalledWith(companyId, "closing");
  expect(deps.removePersonName).not.toHaveBeenCalled();
});

test("refuses without deleting anything when the case changed since the person saw it", async () => {
  const deps = fakes();
  expect(await deleteAccount({ password: "secret", scope: "membership" }, { userId }, deps)).toMatchObject({ error: { code: "DELETION_SCOPE_CHANGED" } });
  expect(await deleteAccount({ password: "secret", scope: "account" }, { userId }, deps)).toMatchObject({ error: { code: "DELETION_SCOPE_CHANGED" } });
  nothingWritten(deps);
});

test("refuses a wrong password and stops checking after too many attempts", async () => {
  const limiter = createFixedWindowLimiter(2, 60_000);
  const deps = fakes({ takeAttempt: (id) => limiter(id).allowed, checkPassword: vi.fn(async () => ok(false)) });
  const attempt = () => deleteAccount({ password: "wrong", scope: "company" }, { userId }, deps);
  expect(await attempt()).toMatchObject({ error: { code: "PASSWORD_INCORRECT" } });
  expect(await attempt()).toMatchObject({ error: { code: "PASSWORD_INCORRECT" } });
  expect(await attempt()).toMatchObject({ error: { code: "TOO_MANY_ATTEMPTS" } });
  expect(deps.checkPassword).toHaveBeenCalledTimes(2);
  nothingWritten(deps);
});

test("answers that the account no longer exists, not that the password is wrong", async () => {
  const gone = fakes({ checkPassword: vi.fn(async () => ok(false)), findAccount: vi.fn(async () => ok(null)) });
  expect(await deleteAccount({ password: "secret", scope: "account" }, { userId }, gone)).toMatchObject({ error: { code: "ACCOUNT_NOT_FOUND" } });
  const closing = fakes({ lockCompany: vi.fn(async () => ok({ name: "Kira Store", closing: true })) });
  expect(await deleteAccount({ password: "secret", scope: "company" }, { userId }, closing)).toMatchObject({ error: { code: "ACCOUNT_NOT_FOUND" } });
  nothingWritten(closing);
});

test("an account that joined a business meanwhile is not deleted as one without it", async () => {
  const deps = fakes({ findAccount: vi.fn(async () => ok({ email: "rosa@example.test", emailVerified: true, companyId: null })), deleteLooseAccount: vi.fn(async () => ok(false)) });
  expect(await deleteAccount({ password: "secret", scope: "account" }, { userId }, deps)).toMatchObject({ error: { code: "DELETION_SCOPE_CHANGED" } });
});
