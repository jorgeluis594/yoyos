import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { afterTransactionCommit, getCompanyId, withinTransaction, type TransactionOptions } from "@core/src/shared/infrastructure/persistance";
import { findUserNames } from "@core/src/features/users/composition";
import { orders } from "@core/src/features/orders/composition";
import { branches, saleBranch, type WorkplaceAccess } from "@core/src/features/branches/composition";
import type { BranchRefusal, Workplaces } from "@core/src/features/branches/domain/workplaces";
import { closeRegister, type CloseRegisterAccess, type CloseRegisterError, type CloseRegisterInput } from "@core/src/features/cash-register/application/close-register";
import { recordExpense, voidExpense, type ExpenseAccess, type RecordExpenseInput } from "@core/src/features/cash-register/application/expenses";
import { openRegister, type OpenRegisterAccess, type OpenRegisterDependencies, type OpenRegisterInput, type RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import { readRegister, type SummaryDependencies } from "@core/src/features/cash-register/application/read-register";
import { listShifts, readShift, type ReadShiftAccess } from "@core/src/features/cash-register/application/read-shifts";
import type { ExpenseId } from "@core/src/features/cash-register/domain/expense";
import type { CashRegisterId, RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { ensureBranchRegister, findOpenShift, findPeopleNames, findShift, insertShift, listClosedShifts, lockOpenShift, lockShift, openedAfter, shiftExists, storeClosure } from "@core/src/features/cash-register/infrastructure/shift-repository";
import { findExpense, insertExpense, listExpenses, markVoided } from "@core/src/features/cash-register/infrastructure/expense-repository";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { removeRegisterPersonName } from "@core/src/features/cash-register/infrastructure/person-name-remover";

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

/** Who acts on the register, with what says in which branches they sell. */
export type RegisterActor = Pick<WorkplaceAccess, "permissions" | "features">;

async function workplacesOf(access: Readonly<{ companyId: OpenRegisterAccess["companyId"]; userId: OpenRegisterAccess["userId"] }> & RegisterActor):
  Promise<Result<Workplaces, RegisterFailure>> {
  const { companyId, userId, permissions, features } = access;
  return branches.loadWorkplaces({ companyId, userId, permissions, features });
}

/** The branch of the register this person asks for; with the feature off, the main one. */
async function branchOf(named: BranchId | null, access: Parameters<typeof workplacesOf>[0]): Promise<Result<BranchId, BranchRefusal | RegisterFailure>> {
  const workplaces = await workplacesOf(access);
  if (!workplaces.success) return workplaces;
  const branch = saleBranch(named, workplaces.data);
  return branch.success ? ok(branch.data.id) : branch;
}

const mayUseShiftBranch = (access: Parameters<typeof workplacesOf>[0]) => async (branchId: BranchId): Promise<Result<boolean, RegisterFailure>> => {
  const workplaces = await workplacesOf(access);
  return workplaces.success ? ok(workplaces.data.sellsIn.some((branch) => branch.id === branchId)) : workplaces;
};

/** The capabilities of the register. They run inside the company's tenant context. */
export const cashRegister = {
  /** Only inside a transaction: empties a deleted person's name in the summaries of closed shifts. */
  removePersonName: removeRegisterPersonName,
  openRegister: async (input: Omit<OpenRegisterInput, "branchId"> & Readonly<{ branchId: BranchId | null }>, access: OpenRegisterAccess & RegisterActor) => {
    const branch = await branchOf(input.branchId, companyOf(access));
    if (!branch.success) return branch;
    const branchId = branch.data;
    return openRegister({ ...input, branchId }, access, { transaction, ensureBranchRegister, findOpenShift, shiftExists, findUserNames: names, clock,
      newRegisterId: () => randomUUID() as CashRegisterId,
      insertShift: async (shift, companyId) => {
        const inserted = await insertShift(shift, companyId);
        if (inserted.success && inserted.data)
          afterTransactionCommit(() => log.info({ event: "register_opened", companyId, userId: access.userId, shiftId: shift.id, branchId }, "register_opened"));
        return inserted;
      } });
  },
  /** The open shift of a branch without its summary; `null` when that register is closed. */
  findOpenShift: async (named: BranchId | null, access: Readonly<{ companyId: OpenRegisterAccess["companyId"]; userId: OpenRegisterAccess["userId"] }> & RegisterActor) => {
    const branch = await branchOf(named, companyOf(access));
    return branch.success ? findOpenShift(access.companyId, branch.data) : branch;
  },
  /** Only inside a transaction: keeps the shift open until it ends. */
  lockOpenShift: (shiftId: RegisterShiftId): ReturnType<typeof lockOpenShift> => lockOpenShift(shiftId, getCompanyId() as OpenRegisterAccess["companyId"]),
  /** The open shift of the branch asked for with its summary, all read from one snapshot. */
  readRegister: async (branchId: BranchId | null, access: Readonly<{ companyId: OpenRegisterAccess["companyId"]; userId: OpenRegisterAccess["userId"] }> & RegisterActor) => {
    const branch = await branchOf(branchId, companyOf(access));
    if (!branch.success) return branch;
    return readRegister({ companyId: access.companyId, branchId: branch.data }, { ...summary, findOpenShift,
      inSnapshot: (read) => transaction(read, { isolationLevel: "RepeatableRead" }) });
  },
  recordExpense: async (input: RecordExpenseInput, access: ExpenseAccess & RegisterActor) =>
    recordExpense(input, companyOf(access), { transaction, lockOpenShift, findExpense, clock, mayUseShiftBranch: mayUseShiftBranch(access),
      insertExpense: async (expense, companyId) => {
        const inserted = await insertExpense(expense, companyId);
        if (inserted.success && inserted.data)
          afterTransactionCommit(() => log.info({ event: "register_expense_recorded", companyId, userId: access.userId, shiftId: expense.shiftId, expenseId: expense.id }, "register_expense_recorded"));
        return inserted;
      } }),
  voidExpense: async (input: Readonly<{ expenseId: ExpenseId }>, access: ExpenseAccess & RegisterActor) => {
    let written = false;
    const voided = await voidExpense(input, companyOf(access), { transaction, lockOpenShift, findExpense, clock, mayUseShiftBranch: mayUseShiftBranch(access),
      markVoided: async (id, by, at, companyId) => {
        const marked = await markVoided(id, by, at, companyId);
        written = marked.success;
        return marked;
      } });
    if (voided.success && written)
      log.info({ event: "register_expense_voided", companyId: access.companyId, userId: access.userId, shiftId: voided.data.shiftId, expenseId: input.expenseId }, "register_expense_voided");
    return voided;
  },
  closeRegister: async (input: CloseRegisterInput, access: CloseRegisterAccess & RegisterActor, surface: "web" | "app" = "web") => {
    const started = performance.now();
    let stored = false;
    const closed = await closeRegister(input, companyOf(access), { ...summary, transaction: <T,>(work: () => Promise<Result<T, CloseRegisterError>>) => transaction(work), lockShift, clock, mayUseShiftBranch: mayUseShiftBranch(access),
      storeClosure: async (shift, companyId) => {
        const saved = await storeClosure(shift, companyId);
        stored = saved.success;
        return saved;
      } });
    const fields = { companyId: access.companyId, userId: access.userId, shiftId: input.shiftId, surface };
    if (!closed.success) log.info({ event: "register_close_refused", ...fields, errorCode: closed.error.code }, "register_close_refused");
    else if (stored) log.info({ event: "register_closed", ...fields, branchId: closed.data.branchId, salesCount: closed.data.summary.salesCount, balanced: closed.data.difference.amount === 0,
      durationMs: Math.round(performance.now() - started) }, "register_closed");
    return closed;
  },
  /** Closed shifts of the branch asked for or of all; with the feature off, only the main branch's. */
  listShifts: async (input: Readonly<{ page: number; branchId: BranchId | null }>,
    access: Readonly<{ companyId: OpenRegisterAccess["companyId"]; userId: OpenRegisterAccess["userId"] }> & RegisterActor) => {
    const workplaces = await workplacesOf(companyOf(access));
    if (!workplaces.success) return workplaces;
    const branchId = workplaces.data.enabled ? input.branchId : workplaces.data.main.id;
    return listShifts({ page: input.page, branchId }, access, { listClosedShifts, findUserNames: names });
  },
  readShift: (input: Readonly<{ shiftId: RegisterShiftId }>, access: ReadShiftAccess) => readShift(input, companyOf(access), { findShift, openedAfter }),
};
