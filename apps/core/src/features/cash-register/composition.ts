import { randomUUID } from "node:crypto";
import { err } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { afterTransactionCommit, getCompanyId, withinTransaction, type TransactionOptions } from "@core/src/shared/infrastructure/persistance";
import { findUserNames } from "@core/src/features/users/composition";
import { orders } from "@core/src/features/orders/composition";
import { closeRegister, type CloseRegisterAccess, type CloseRegisterError, type CloseRegisterInput } from "@core/src/features/cash-register/application/close-register";
import { recordExpense, voidExpense, type ExpenseAccess, type RecordExpenseInput } from "@core/src/features/cash-register/application/expenses";
import { openRegister, type OpenRegisterAccess, type OpenRegisterDependencies, type OpenRegisterInput, type RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import { readRegister, type SummaryDependencies } from "@core/src/features/cash-register/application/read-register";
import { listShifts, readShift, type ReadShiftAccess } from "@core/src/features/cash-register/application/read-shifts";
import type { ExpenseId } from "@core/src/features/cash-register/domain/expense";
import type { CashRegisterId, RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { ensureMainRegister, findOpenShift, findPeopleNames, findShift, insertShift, listClosedShifts, lockOpenShift, lockShift, openedAfter, shiftExists, storeClosure } from "@core/src/features/cash-register/infrastructure/shift-repository";
import { findExpense, insertExpense, listExpenses, markVoided } from "@core/src/features/cash-register/infrastructure/expense-repository";

const unavailable: RegisterFailure = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the register" };
const limits: TransactionOptions = { lockTimeoutMs: 2000, statementTimeoutMs: 3000 };

async function transaction<T, E extends AppError>(work: () => Promise<Result<T, E>>, options: TransactionOptions = limits): Promise<Result<T, E | RegisterFailure>> {
  try {
    return await withinTransaction(work, options);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_complete_register_transaction", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_complete_register_transaction");
    return err(unavailable);
  }
}

const names: OpenRegisterDependencies["findUserNames"] = async (ids) => {
  const found = await findUserNames(ids);
  return found.success ? found : err(unavailable);
};

const summary: SummaryDependencies = { readShiftSales: orders.readShiftSales, listExpenses, findPeopleNames };
const clock = () => new Date();

/** The register has the company of the tenant context; a different one is a programming error. */
function companyOf<A extends Readonly<{ companyId: string }>>(access: A): A {
  if (getCompanyId() !== access.companyId) throw new Error("Register company differs from tenant context");
  return access;
}

/** The capabilities of the register. They run inside the company's tenant context. */
export const cashRegister = {
  openRegister: async (input: OpenRegisterInput, access: OpenRegisterAccess) =>
    openRegister(input, companyOf(access), { transaction, ensureMainRegister, findOpenShift, shiftExists, findUserNames: names, clock,
      newRegisterId: () => randomUUID() as CashRegisterId,
      insertShift: async (shift, companyId) => {
        const inserted = await insertShift(shift, companyId);
        if (inserted.success && inserted.data)
          afterTransactionCommit(() => log.info({ event: "register_opened", companyId, userId: access.userId, shiftId: shift.id }, "register_opened"));
        return inserted;
      } }),
  /** The open shift without its summary; `null` when the register is closed. */
  findOpenShift: () => findOpenShift(getCompanyId() as OpenRegisterAccess["companyId"]),
  /** Only inside a transaction: keeps the shift open until it ends. */
  lockOpenShift: (shiftId: RegisterShiftId): ReturnType<typeof lockOpenShift> => lockOpenShift(shiftId, getCompanyId() as OpenRegisterAccess["companyId"]),
  /** The open shift with its summary, all read from one snapshot. */
  readRegister: (access: Readonly<{ companyId: OpenRegisterAccess["companyId"] }>) =>
    readRegister(companyOf(access), { ...summary, findOpenShift, inSnapshot: (read) => transaction(read, { isolationLevel: "RepeatableRead" }) }),
  recordExpense: async (input: RecordExpenseInput, access: ExpenseAccess) =>
    recordExpense(input, companyOf(access), { transaction, lockOpenShift, findExpense, clock,
      insertExpense: async (expense, companyId) => {
        const inserted = await insertExpense(expense, companyId);
        if (inserted.success && inserted.data)
          afterTransactionCommit(() => log.info({ event: "register_expense_recorded", companyId, userId: access.userId, shiftId: expense.shiftId, expenseId: expense.id }, "register_expense_recorded"));
        return inserted;
      } }),
  voidExpense: async (input: Readonly<{ expenseId: ExpenseId }>, access: ExpenseAccess) => {
    let written = false;
    const voided = await voidExpense(input, companyOf(access), { transaction, lockOpenShift, findExpense, clock,
      markVoided: async (id, by, at, companyId) => {
        const marked = await markVoided(id, by, at, companyId);
        written = marked.success;
        return marked;
      } });
    if (voided.success && written)
      log.info({ event: "register_expense_voided", companyId: access.companyId, userId: access.userId, shiftId: voided.data.shiftId, expenseId: input.expenseId }, "register_expense_voided");
    return voided;
  },
  closeRegister: async (input: CloseRegisterInput, access: CloseRegisterAccess) => {
    const started = performance.now();
    let stored = false;
    const closed = await closeRegister(input, companyOf(access), { ...summary, transaction: <T,>(work: () => Promise<Result<T, CloseRegisterError>>) => transaction(work), lockShift, clock,
      storeClosure: async (shift, companyId) => {
        const saved = await storeClosure(shift, companyId);
        stored = saved.success;
        return saved;
      } });
    const fields = { companyId: access.companyId, userId: access.userId, shiftId: input.shiftId };
    if (!closed.success) log.info({ event: "register_close_refused", ...fields, errorCode: closed.error.code }, "register_close_refused");
    else if (stored) log.info({ event: "register_closed", ...fields, salesCount: closed.data.summary.salesCount, balanced: closed.data.difference.amount === 0,
      durationMs: Math.round(performance.now() - started) }, "register_closed");
    return closed;
  },
  listShifts: (input: Readonly<{ page: number }>, access: Readonly<{ companyId: OpenRegisterAccess["companyId"] }>) =>
    listShifts(input, companyOf(access), { listClosedShifts, findUserNames: names }),
  readShift: (input: Readonly<{ shiftId: RegisterShiftId }>, access: ReadShiftAccess) => readShift(input, companyOf(access), { findShift, openedAfter }),
};
