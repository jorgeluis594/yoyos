import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Currency, Money } from "@shared/money";
import type { RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import { parseExpense, type Expense, type ExpenseId, type InvalidExpense } from "@core/src/features/cash-register/domain/expense";
import type { OpenShift, RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { BranchId } from "@core/src/features/branches/domain/branch";

export type ExpenseAccess = Readonly<{ companyId: CompanyId; userId: UserId; currency: Currency }>;
export type RecordExpenseInput = Readonly<{ expenseId: ExpenseId; shiftId: RegisterShiftId; amount: number; motive: string }>;
export type ShiftClosed = Readonly<{ code: "SHIFT_CLOSED"; message: string }>;
/** The person does not sell in the branch of the shift. */
export type ShiftBranchRefused = Readonly<{ code: "BRANCH_NOT_ALLOWED"; message: string }>;
export type RecordExpenseError = InvalidExpense | ShiftBranchRefused | ShiftClosed | Readonly<{ code: "EXPENSE_ID_CONFLICT"; message: string }> | RegisterFailure;
export type VoidExpenseError = ShiftBranchRefused | ShiftClosed | Readonly<{ code: "EXPENSE_NOT_FOUND"; message: string }> | RegisterFailure;

type ExpenseDependencies<E extends AppError> = Readonly<{
  transaction: <T>(work: () => Promise<Result<T, E>>) => Promise<Result<T, E | RegisterFailure>>;
  /** Shares the open shift's row until the transaction ends, so closing waits; `null` when it is closed. */
  lockOpenShift: (shiftId: RegisterShiftId, companyId: CompanyId) => Promise<Result<OpenShift | null, RegisterFailure>>;
  /** Whether the person of the request sells in this branch. */
  mayUseShiftBranch: (branchId: BranchId) => Promise<Result<boolean, RegisterFailure>>;
  findExpense: (expenseId: ExpenseId, companyId: CompanyId) => Promise<Result<Expense | null, RegisterFailure>>;
  clock: () => Date;
}>;

export type RecordExpenseDependencies = ExpenseDependencies<RecordExpenseError> & Readonly<{
  /** `false` when the id is taken; nothing is written then. */
  insertExpense: (expense: Expense, companyId: CompanyId) => Promise<Result<boolean, RegisterFailure>>;
}>;

export type VoidExpenseDependencies = ExpenseDependencies<VoidExpenseError> & Readonly<{
  /** Writes only while the expense is not voided. */
  markVoided: (expenseId: ExpenseId, by: UserId, at: Date, companyId: CompanyId) => Promise<Result<null, RegisterFailure>>;
}>;

const refusedBranch = (): Result<never, ShiftBranchRefused> => err({ code: "BRANCH_NOT_ALLOWED", message: "The branch is not one of yours" });

const closed = (): Result<never, ShiftClosed> => err({ code: "SHIFT_CLOSED", message: "The shift is closed" });

/** The stored expense when it is the one being repeated. */
function repeated(stored: Expense, wanted: Readonly<{ shiftId: RegisterShiftId; amount: Money; motive: string }>): Result<Expense, RecordExpenseError> {
  return stored.shiftId === wanted.shiftId && stored.amount.amount === wanted.amount.amount && stored.motive === wanted.motive
    ? ok(stored) : err({ code: "EXPENSE_ID_CONFLICT", message: "Another expense has that id" });
}

/** A retry that finds its expense stored succeeds even if the shift closed meanwhile. */
export async function recordExpense(input: RecordExpenseInput, access: ExpenseAccess, deps: RecordExpenseDependencies): Promise<Result<Expense, RecordExpenseError>> {
  const parsed = parseExpense(input, access.currency);
  if (!parsed.success) return parsed;
  const wanted = { shiftId: input.shiftId, ...parsed.data };
  return deps.transaction<Expense>(async () => {
    const shift = await deps.lockOpenShift(input.shiftId, access.companyId);
    if (!shift.success) return shift;
    if (shift.data) {
      const allowed = await deps.mayUseShiftBranch(shift.data.branchId);
      if (!allowed.success) return allowed;
      if (!allowed.data) return refusedBranch();
      const expense: Expense = { id: input.expenseId, ...wanted, recordedBy: access.userId, recordedAt: deps.clock(), voided: null };
      const inserted = await deps.insertExpense(expense, access.companyId);
      if (!inserted.success) return inserted;
      if (inserted.data) return ok(expense);
    }
    const stored = await deps.findExpense(input.expenseId, access.companyId);
    if (!stored.success) return stored;
    if (stored.data) return repeated(stored.data, wanted);
    return shift.data ? err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record the expense" }) : closed();
  });
}

/** An expense already voided is a success that answers it as it is. */
export function voidExpense(input: Readonly<{ expenseId: ExpenseId }>, access: ExpenseAccess, deps: VoidExpenseDependencies): Promise<Result<Expense, VoidExpenseError>> {
  return deps.transaction<Expense>(async () => {
    const found = await deps.findExpense(input.expenseId, access.companyId);
    if (!found.success) return found;
    if (!found.data) return err({ code: "EXPENSE_NOT_FOUND", message: "Expense not found" });
    const shift = await deps.lockOpenShift(found.data.shiftId, access.companyId);
    if (!shift.success) return shift;
    if (shift.data) {
      const allowed = await deps.mayUseShiftBranch(shift.data.branchId);
      if (!allowed.success) return allowed;
      if (!allowed.data) return refusedBranch();
    }
    if (shift.data && !found.data.voided) {
      const marked = await deps.markVoided(input.expenseId, access.userId, deps.clock(), access.companyId);
      if (!marked.success) return marked;
    }
    const stored = await deps.findExpense(input.expenseId, access.companyId);
    if (!stored.success) return stored;
    return stored.data?.voided ? ok(stored.data) : closed();
  });
}
