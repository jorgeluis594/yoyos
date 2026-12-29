import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { runDeletionCommand, type DeletionCommand } from "@core/src/features/account-deletion/presentation/deletion-command";

const companyId = "00000000-0000-4000-8000-000000000001" as CompanyId;
const luis = { userId: "luis" as UserId, name: "Luis", email: "luis@example.test", company: { id: companyId, name: "Kira Store" } };

function command(args: string[], answer: string) {
  const accounts = { find: vi.fn(async () => ok(luis)), delete: vi.fn(async () => ok(null)) };
  const businesses = {
    preview: vi.fn(async () => ok({ name: "Kira Store", country: "PE", people: [
      { name: "Rosa", email: "rosa@example.test", role: "admin", active: false, createdOn: "2026-03-05" },
    ], rows: [{ table: "Order", count: 2 }], files: 1 })),
    erase: vi.fn(async () => ok(null)),
  };
  const printed: string[] = [];
  const run: DeletionCommand = { args, accounts, businesses, ask: async () => answer, print: (text) => printed.push(text), fail: (text) => printed.push(text) };
  return { run, accounts, businesses, printed };
}

test.each([["account", luis.email], ["business", companyId]])("shows what goes and deletes no %s unless it is typed back", async (target, value) => {
  const { run, accounts, businesses, printed } = command([target, value], "");

  expect(await runDeletionCommand(run)).toBe(1);
  expect(printed[0]).toContain("Kira Store");
  expect(accounts.delete).not.toHaveBeenCalled();
  expect(businesses.erase).not.toHaveBeenCalled();
});

test("shows the business of an account by id, and who of a business is deactivated and since when they exist", async () => {
  const account = command(["account", luis.email], "");
  const business = command(["business", companyId], "");

  await runDeletionCommand(account.run);
  await runDeletionCommand(business.run);

  expect(account.printed[0]).toContain(companyId);
  expect(business.printed[0]).toContain("Rosa <rosa@example.test> admin, alta 2026-03-05, desactivada");
});

test("deletes the account when its email is typed back", async () => {
  const { run, accounts } = command(["account", luis.email], luis.email);

  expect(await runDeletionCommand(run)).toBe(0);
  expect(accounts.delete).toHaveBeenCalledWith(luis);
});

test("deletes the business when its name is typed back", async () => {
  const { run, businesses } = command(["business", companyId], "Kira Store");

  expect(await runDeletionCommand(run)).toBe(0);
  expect(businesses.erase).toHaveBeenCalledWith(companyId);
});

test("without the administrator connection a business is not touched, and bad arguments do nothing", async () => {
  const { run, accounts } = command(["business", companyId], "Kira Store");

  expect(await runDeletionCommand({ ...run, businesses: null })).toBe(1);
  expect(await runDeletionCommand({ ...run, args: ["business", "Kira Store"] })).toBe(2);
  expect(accounts.find).not.toHaveBeenCalled();
});
