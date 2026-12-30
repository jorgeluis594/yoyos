import { err } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import { isBranchRefusal, type ClosedShift, type RegisterRefusal, type RegisterState, type ShiftPage } from "../domain/register";

/** `not_sent`: nothing was saved. `lost`: the request may or may not have taken effect. `refused`: core said no. */
export type RegisterFailure = Readonly<{ message: string }> & (
  | Readonly<{ kind: "not_sent" }> | Readonly<{ kind: "lost" }> | Readonly<{ kind: "refused"; refusal: RegisterRefusal }>);

export type OpenInput = Readonly<{ shiftId: string; openingAmount: number; branchId: string | null }>;
export type ExpenseInput = Readonly<{ expenseId: string; shiftId: string; amount: number; motive: string }>;
export type CloseInput = Readonly<{ shiftId: string; countedAmount: number; expectedCash: number }>;

export type RegisterApi = Readonly<{
  readRegister: (branchId: string | null) => Promise<Result<RegisterState, RegisterFailure>>;
  readShift: (shiftId: string) => Promise<Result<ClosedShift, RegisterFailure>>;
  listShifts: (page: number, branchId: string | null) => Promise<Result<ShiftPage, RegisterFailure>>;
  open: (input: OpenInput) => Promise<Result<null, RegisterFailure>>;
  recordExpense: (input: ExpenseInput) => Promise<Result<null, RegisterFailure>>;
  voidExpense: (expenseId: string) => Promise<Result<null, RegisterFailure>>;
  close: (input: CloseInput) => Promise<Result<ClosedShift, RegisterFailure>>;
}>;

/** An expense id that is not yet known to be stored, or that a new form must reuse. `unanswered`: it was sent and no answer is known. */
export type PendingExpense = Readonly<{ expenseId: string; shiftId: string; unanswered: boolean }>;
export type PendingExpenses = Readonly<{
  get: (scope: string) => PendingExpense | null;
  set: (scope: string, pending: PendingExpense) => void;
  clear: (scope: string) => void;
}>;

export type RegisterDependencies = Readonly<{ api: RegisterApi; isOnline: () => Promise<boolean>; pending: PendingExpenses; newId: () => string }>;

export type OpenOutcome =
  | Readonly<{ status: "opened" | "shift_closed" | "invalid_amount" | "branch_lost" | "not_sent" | "unverified" }>
  | Readonly<{ status: "already_open"; openedByName: string; openedAt: string; openingAmount: Money }>;
export type ExpenseOutcome =
  | Readonly<{ status: "recorded" | "not_sent" | "invalid" | "conflict" | "branch_lost" | "unverified" }>
  /** `maybeRecorded`: the unanswered expense may be in the shift that closed. */
  | Readonly<{ status: "shift_closed"; maybeRecorded: boolean }>;
export type PreparedExpense =
  | Readonly<{ status: "ready"; expenseId: string }>
  /** `unverified`: the earlier expense is still unknown, so no other one is offered. */
  | Readonly<{ status: "unverified" | "stored_earlier" | "maybe_in_closed_shift" | "branch_lost" }>;
export type VoidOutcome = Readonly<{ status: "voided" | "not_sent" | "closed" | "branch_lost" | "unverified" }>;
export type CloseOutcome =
  | Readonly<{ status: "closed"; shift: ClosedShift }>
  | Readonly<{ status: "changed"; expectedCash: Money }>
  | Readonly<{ status: "closed_by_other"; name: string | null }>
  | Readonly<{ status: "invalid_amount" | "branch_lost" | "not_sent" | "unverified" }>;

/** What a screen is told while a lost answer is being checked. */
type Verifying = () => void;

/** Sends a register request only with a connection: without it, nothing leaves the phone. */
async function sendOnline<T>(deps: RegisterDependencies, send: () => Promise<Result<T, RegisterFailure>>): Promise<Result<T, RegisterFailure>> {
  return await deps.isOnline() ? send() : err({ kind: "not_sent", message: "No connection" });
}

export async function openRegister(deps: RegisterDependencies, input: OpenInput, onVerifying: Verifying = () => {}): Promise<OpenOutcome> {
  const sent = await sendOnline(deps, () => deps.api.open(input));
  if (sent.success) return { status: "opened" };
  const failure = sent.error;
  if (failure.kind === "not_sent") return { status: "not_sent" };
  if (failure.kind === "refused") {
    const { refusal } = failure;
    if (refusal.code === "SHIFT_ALREADY_OPEN") {
      const { openedByName, openedAt, openingAmount } = refusal;
      return { status: "already_open", openedByName, openedAt, openingAmount };
    }
    if (refusal.code === "SHIFT_ALREADY_CLOSED") return { status: "shift_closed" };
    if (refusal.code === "INVALID_AMOUNT") return { status: "invalid_amount" };
    return { status: isBranchRefusal(refusal) ? "branch_lost" : "not_sent" };
  }
  onVerifying();
  const state = await deps.api.readRegister(input.branchId);
  // Opening again repeats the same shift id, so it is safe when the register cannot be read.
  if (!state.success) return { status: "unverified" };
  return { status: state.data.status === "open" ? "opened" : "not_sent" };
}

/** Looks for an expense that got no answer before its id is used again or forgotten. */
export async function verifyExpense(deps: RegisterDependencies, scope: string, branchId: string | null, input: Readonly<{ expenseId: string; shiftId: string }>): Promise<ExpenseOutcome> {
  const state = await deps.api.readRegister(branchId);
  if (!state.success) return { status: "unverified" };
  if (state.data.status === "closed" || state.data.shift.id !== input.shiftId) {
    deps.pending.clear(scope);
    return { status: "shift_closed", maybeRecorded: true };
  }
  if (state.data.summary.expenses.some((expense) => expense.id === input.expenseId)) {
    deps.pending.clear(scope);
    return { status: "recorded" };
  }
  deps.pending.set(scope, { ...input, unanswered: false });
  return { status: "not_sent" };
}

/** `scope` is the account and branch the expense is recorded for. The id is kept until the expense is known. */
export async function recordExpense(deps: RegisterDependencies, scope: string, branchId: string | null, input: ExpenseInput, onVerifying: Verifying = () => {}): Promise<ExpenseOutcome> {
  if (!await deps.isOnline()) return { status: "not_sent" };
  const identity = { expenseId: input.expenseId, shiftId: input.shiftId };
  deps.pending.set(scope, { ...identity, unanswered: true });
  const sent = await deps.api.recordExpense(input);
  if (sent.success) { deps.pending.clear(scope); return { status: "recorded" }; }
  const failure = sent.error;
  if (failure.kind === "lost") { onVerifying(); return verifyExpense(deps, scope, branchId, identity); }
  deps.pending.set(scope, { ...identity, unanswered: false });
  if (failure.kind === "not_sent") return { status: "not_sent" };
  const { code } = failure.refusal;
  if (code === "SHIFT_CLOSED" || code === "SHIFT_NOT_FOUND") { deps.pending.clear(scope); return { status: "shift_closed", maybeRecorded: false }; }
  if (code === "EXPENSE_ID_CONFLICT") { deps.pending.clear(scope); return { status: "conflict" }; }
  if (code === "INVALID_EXPENSE" || code === "INVALID_AMOUNT") return { status: "invalid" };
  return { status: isBranchRefusal(failure.refusal) ? "branch_lost" : "not_sent" };
}

/** **Registrar gasto**: an earlier expense without an answer is looked for before another one is offered. */
export async function prepareExpense(deps: RegisterDependencies, scope: string, branchId: string | null, shiftId: string): Promise<PreparedExpense> {
  const earlier = deps.pending.get(scope);
  if (earlier?.unanswered) {
    const state = await deps.api.readRegister(branchId);
    if (!state.success) return { status: state.error.kind === "refused" && isBranchRefusal(state.error.refusal) ? "branch_lost" : "unverified" };
    if (state.data.status === "open" && state.data.summary.expenses.some((expense) => expense.id === earlier.expenseId)) {
      deps.pending.clear(scope);
      return { status: "stored_earlier" };
    }
    if (state.data.status === "closed" || state.data.shift.id !== earlier.shiftId) {
      deps.pending.clear(scope);
      return { status: "maybe_in_closed_shift" };
    }
  }
  const expenseId = earlier?.shiftId === shiftId ? earlier.expenseId : deps.newId();
  deps.pending.set(scope, { expenseId, shiftId, unanswered: false });
  return { status: "ready", expenseId };
}

export async function voidExpense(deps: RegisterDependencies, branchId: string | null, expenseId: string, onVerifying: Verifying = () => {}): Promise<VoidOutcome> {
  const sent = await sendOnline(deps, () => deps.api.voidExpense(expenseId));
  if (sent.success) return { status: "voided" };
  const failure = sent.error;
  if (failure.kind === "not_sent") return { status: "not_sent" };
  if (failure.kind === "refused") {
    if (failure.refusal.code === "SHIFT_CLOSED") return { status: "closed" };
    return { status: isBranchRefusal(failure.refusal) ? "branch_lost" : "not_sent" };
  }
  onVerifying();
  const state = await deps.api.readRegister(branchId);
  if (!state.success) return { status: "unverified" };
  if (state.data.status === "closed") return { status: "closed" };
  return { status: state.data.summary.expenses.some((expense) => expense.id === expenseId && expense.voided) ? "voided" : "not_sent" };
}

/** Says whether an unanswered closing did close: the shift is read, and only «not found» says the register is worth reading. */
export async function verifyClose(deps: RegisterDependencies, branchId: string | null, shiftId: string): Promise<CloseOutcome> {
  const shift = await deps.api.readShift(shiftId);
  if (shift.success) return { status: "closed", shift: shift.data };
  if (shift.error.kind !== "refused" || shift.error.refusal.code !== "SHIFT_NOT_FOUND") return { status: "unverified" };
  const state = await deps.api.readRegister(branchId);
  if (!state.success) return { status: "unverified" };
  return state.data.status === "open" && state.data.shift.id === shiftId ? { status: "not_sent" } : { status: "closed_by_other", name: null };
}

export async function closeRegister(deps: RegisterDependencies, branchId: string | null, input: CloseInput, onVerifying: Verifying = () => {}): Promise<CloseOutcome> {
  const sent = await sendOnline(deps, () => deps.api.close(input));
  if (sent.success) return { status: "closed", shift: sent.data };
  const failure = sent.error;
  if (failure.kind === "not_sent") return { status: "not_sent" };
  if (failure.kind === "lost") { onVerifying(); return verifyClose(deps, branchId, input.shiftId); }
  const { refusal } = failure;
  if (refusal.code === "EXPECTED_CASH_CHANGED") return { status: "changed", expectedCash: refusal.expectedCash };
  if (refusal.code === "SHIFT_ALREADY_CLOSED") return { status: "closed_by_other", name: refusal.closedByName ?? null };
  if (refusal.code === "SHIFT_NOT_FOUND") return { status: "closed_by_other", name: null };
  if (refusal.code === "INVALID_AMOUNT") return { status: "invalid_amount" };
  return { status: isBranchRefusal(refusal) ? "branch_lost" : "not_sent" };
}

export function createRegisterOperations(deps: RegisterDependencies) {
  return {
    readRegister: (branchId: string | null) => deps.api.readRegister(branchId),
    readShift: (shiftId: string) => deps.api.readShift(shiftId),
    listShifts: (page: number, branchId: string | null) => deps.api.listShifts(page, branchId),
    newShiftId: () => deps.newId(),
    openRegister: (input: OpenInput, onVerifying?: Verifying) => openRegister(deps, input, onVerifying),
    prepareExpense: (scope: string, branchId: string | null, shiftId: string) => prepareExpense(deps, scope, branchId, shiftId),
    recordExpense: (scope: string, branchId: string | null, input: ExpenseInput, onVerifying?: Verifying) => recordExpense(deps, scope, branchId, input, onVerifying),
    verifyExpense: (scope: string, branchId: string | null, input: Readonly<{ expenseId: string; shiftId: string }>) => verifyExpense(deps, scope, branchId, input),
    voidExpense: (branchId: string | null, expenseId: string, onVerifying?: Verifying) => voidExpense(deps, branchId, expenseId, onVerifying),
    closeRegister: (branchId: string | null, input: CloseInput, onVerifying?: Verifying) => closeRegister(deps, branchId, input, onVerifying),
    verifyClose: (branchId: string | null, shiftId: string) => verifyClose(deps, branchId, shiftId),
  };
}

export type RegisterOperations = ReturnType<typeof createRegisterOperations>;
