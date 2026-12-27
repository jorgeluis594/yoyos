import { err, ok } from "@shared/functional";
import { createPendingExpenses } from "../infrastructure/pending-expenses";
import type { RegisterState } from "../domain/register";
import { createRegisterOperations, type RegisterApi } from "./register-operations";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const lost = err({ kind: "lost" as const, message: "lost" });
const open = (expenseIds: readonly string[] = [], shiftId = "shift") => ({
  status: "open", shift: { id: shiftId, openingAmount: money(100), openedAt: "2026-12-27T13:00:00.000Z", openedByName: "Rosa" },
  summary: { salesCount: 0, soldAmount: money(0), byMethod: [], bySeller: [], cash: { opening: money(100), received: money(0), expenses: money(0), expected: money(100) },
    expenses: expenseIds.map((id) => ({ id, amount: money(20), motive: "Taxi", recordedByName: "Rosa", recordedAt: "2026-12-27T14:00:00.000Z", voided: null })) },
}) satisfies RegisterState;

function setup(api: Partial<RegisterApi> = {}, online = true) {
  let next = 0;
  const full = {
    readRegister: jest.fn().mockResolvedValue(ok(open())), readShift: jest.fn(), listShifts: jest.fn(), open: jest.fn().mockResolvedValue(ok(null)),
    recordExpense: jest.fn().mockResolvedValue(ok(null)), voidExpense: jest.fn().mockResolvedValue(ok(null)), close: jest.fn(), ...api,
  };
  const operations = createRegisterOperations({ api: full, isOnline: async () => online, pending: createPendingExpenses(), newId: () => `expense-${++next}` });
  return { api: full, operations };
}

const input = (expenseId: string) => ({ expenseId, shiftId: "shift", amount: 20, motive: "Taxi" });
const idOf = (prepared: Awaited<ReturnType<ReturnType<typeof createRegisterOperations>["prepareExpense"]>>) => "expenseId" in prepared ? prepared.expenseId : "";

test("an expense without an answer is looked for before another one", async () => {
  const readRegister = jest.fn().mockResolvedValue(err({ kind: "lost", message: "lost" }));
  const { operations } = setup({ recordExpense: jest.fn().mockResolvedValue(lost), readRegister });
  const first = idOf(await operations.prepareExpense("account", null, "shift"));
  expect(await operations.recordExpense("account", null, input(first))).toEqual({ status: "unverified" });

  // Still unreadable: no form is offered until the earlier one is known.
  expect(await operations.prepareExpense("account", null, "shift")).toEqual({ status: "unverified" });

  readRegister.mockResolvedValue(ok(open([first])));
  expect(await operations.prepareExpense("account", null, "shift")).toEqual({ status: "stored_earlier" });
  expect(idOf(await operations.prepareExpense("account", null, "shift"))).not.toBe(first);
});

test("an unanswered expense of a shift that was closed is said, not repeated", async () => {
  const readRegister = jest.fn().mockResolvedValue(err({ kind: "lost", message: "lost" }));
  const { operations } = setup({ recordExpense: jest.fn().mockResolvedValue(lost), readRegister });
  const first = idOf(await operations.prepareExpense("account", null, "shift"));
  await operations.recordExpense("account", null, input(first));
  readRegister.mockResolvedValue(ok(open([], "next-shift")));
  expect(await operations.prepareExpense("account", null, "next-shift")).toEqual({ status: "maybe_in_closed_shift" });
});

test("an earlier expense that cannot be checked keeps its own shift", async () => {
  const readRegister = jest.fn().mockResolvedValue(err({ kind: "lost", message: "lost" }));
  const { operations } = setup({ recordExpense: jest.fn().mockResolvedValue(lost), readRegister });
  const first = idOf(await operations.prepareExpense("account", null, "shift"));
  await operations.recordExpense("account", null, input(first));
  // Another shift was opened meanwhile, and the register still cannot be read.
  expect(await operations.prepareExpense("account", null, "next-shift")).toEqual({ status: "unverified" });
  readRegister.mockResolvedValue(ok(open([], "next-shift")));
  expect(await operations.prepareExpense("account", null, "next-shift")).toEqual({ status: "maybe_in_closed_shift" });
});

test("a lost answer to an expense is verified against the register", async () => {
  const readRegister = jest.fn().mockResolvedValue(ok(open(["expense-1"])));
  const { operations, api } = setup({ recordExpense: jest.fn().mockResolvedValue(lost), readRegister });
  expect(await operations.recordExpense("account", null, input("expense-1"))).toEqual({ status: "recorded" });
  readRegister.mockResolvedValue(ok(open()));
  expect(await operations.recordExpense("account", null, input("expense-2"))).toEqual({ status: "not_sent" });
  expect(api.recordExpense).toHaveBeenCalledTimes(2);
});

test("without connection nothing is sent to the register", async () => {
  const { operations, api } = setup({}, false);
  expect(await operations.openRegister({ shiftId: "shift", openingAmount: 100, branchId: null })).toEqual({ status: "not_sent" });
  expect(await operations.recordExpense("account", null, input("expense-1"))).toEqual({ status: "not_sent" });
  expect(await operations.voidExpense(null, "expense-1")).toEqual({ status: "not_sent" });
  expect(await operations.closeRegister(null, { shiftId: "shift", countedAmount: 1, expectedCash: 1 })).toEqual({ status: "not_sent" });
  for (const call of [api.open, api.recordExpense, api.voidExpense, api.close]) expect(call).not.toHaveBeenCalled();
});

test("a lost answer to an opening is settled by reading the register", async () => {
  const readRegister = jest.fn().mockResolvedValueOnce(ok(open())).mockResolvedValueOnce(ok({ status: "closed" })).mockResolvedValueOnce(err({ kind: "lost", message: "lost" }));
  const { operations } = setup({ open: jest.fn().mockResolvedValue(lost), readRegister });
  const opening = { shiftId: "shift", openingAmount: 100, branchId: null };
  expect(await operations.openRegister(opening)).toEqual({ status: "opened" });
  expect(await operations.openRegister(opening)).toEqual({ status: "not_sent" });
  expect(await operations.openRegister(opening)).toEqual({ status: "unverified" });
});

test("a lost answer to a closing ends in the final summary or in the shift still open", async () => {
  const shift = { id: "shift" };
  const notFound = err({ kind: "refused", message: "none", refusal: { code: "SHIFT_NOT_FOUND" } });
  const readShift = jest.fn().mockResolvedValueOnce(ok(shift)).mockResolvedValue(notFound);
  const readRegister = jest.fn().mockResolvedValueOnce(ok(open())).mockResolvedValueOnce(ok({ status: "closed" }));
  const { operations } = setup({ close: jest.fn().mockResolvedValue(lost), readShift, readRegister });
  const closing = { shiftId: "shift", countedAmount: 100, expectedCash: 100 };
  expect(await operations.closeRegister(null, closing)).toEqual({ status: "closed", shift });
  expect(await operations.closeRegister(null, closing)).toEqual({ status: "not_sent" });
  expect(await operations.closeRegister(null, closing)).toEqual({ status: "closed_by_other", name: null });
});

test("an expense left unanswered in a branch the person lost says the branch was lost", async () => {
  const readRegister = jest.fn().mockResolvedValue(err({ kind: "lost", message: "lost" }));
  const { operations } = setup({ recordExpense: jest.fn().mockResolvedValue(lost), readRegister });
  const first = idOf(await operations.prepareExpense("account", "branch", "shift"));
  await operations.recordExpense("account", "branch", input(first));
  readRegister.mockResolvedValue(err({ kind: "refused", message: "no", refusal: { code: "BRANCH_NOT_ALLOWED" } }));
  expect(await operations.prepareExpense("account", "branch", "shift")).toEqual({ status: "branch_lost" });
});
