import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Currency, Money } from "@shared/money";
import type { RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import { buildSummary, type SummaryDependencies } from "@core/src/features/cash-register/application/read-register";
import type { SignedMoney } from "@core/src/features/cash-register/domain/shift-summary";
import { parseExpectedCash, parseOpeningAmount, type ClosedShift, type InvalidAmount, type RegisterShift, type RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { BranchId } from "@core/src/features/branches/domain/branch";

export type CloseRegisterInput = Readonly<{ shiftId: RegisterShiftId; countedAmount: number; expectedCash: number }>;
export type CloseRegisterAccess = Readonly<{ companyId: CompanyId; userId: UserId; currency: Currency }>;
export type CloseRegisterError =
  | InvalidAmount
  | Readonly<{ code: "BRANCH_NOT_ALLOWED"; message: string }>
  | Readonly<{ code: "SHIFT_NOT_FOUND"; message: string }>
  | Readonly<{ code: "EXPECTED_CASH_CHANGED"; message: string; expectedCash: SignedMoney }>
  | Readonly<{ code: "SHIFT_ALREADY_CLOSED"; message: string; closedByName: string }>
  | RegisterFailure;

export type CloseRegisterDependencies = SummaryDependencies & Readonly<{
  transaction: <T>(work: () => Promise<Result<T, CloseRegisterError>>) => Promise<Result<T, CloseRegisterError>>;
  /** Takes the shift's row alone until the transaction ends: it waits for the charges and expenses that share it. */
  lockShift: (shiftId: RegisterShiftId, companyId: CompanyId) => Promise<Result<RegisterShift | null, RegisterFailure>>;
  /** Whether the person of the request sells in this branch. */
  mayUseShiftBranch: (branchId: BranchId) => Promise<Result<boolean, RegisterFailure>>;
  storeClosure: (shift: ClosedShift, companyId: CompanyId) => Promise<Result<null, RegisterFailure>>;
  clock: () => Date;
}>;

export async function closeRegister(input: CloseRegisterInput, access: CloseRegisterAccess, deps: CloseRegisterDependencies): Promise<Result<ClosedShift, CloseRegisterError>> {
  // The counted cash has the rules of the opening amount: zero or more, with up to two decimals.
  const counted = parseOpeningAmount(input.countedAmount, access.currency);
  if (!counted.success) return counted;
  const shown = parseExpectedCash(input.expectedCash, access.currency);
  if (!shown.success) return shown;
  return deps.transaction<ClosedShift>(async () => {
    const locked = await deps.lockShift(input.shiftId, access.companyId);
    if (!locked.success) return locked;
    const shift = locked.data;
    if (!shift) return err({ code: "SHIFT_NOT_FOUND", message: "Shift not found" });
    const allowed = await deps.mayUseShiftBranch(shift.branchId);
    if (!allowed.success) return allowed;
    if (!allowed.data) return err({ code: "BRANCH_NOT_ALLOWED", message: "The branch is not one of yours" });
    if (shift.status === "closed") return repeatedClosing(shift, counted.data, access.userId);
    const built = await buildSummary(shift, access.companyId, [shift.openedByUserId, access.userId], deps);
    if (!built.success) return built;
    const { expected } = built.data.summary.cash;
    if (cents(expected) !== cents(shown.data)) return err({ code: "EXPECTED_CASH_CHANGED", message: "The expected cash changed", expectedCash: expected });
    const closedShift: ClosedShift = { ...shift, status: "closed", closedAt: deps.clock(), closedByUserId: access.userId, countedAmount: counted.data, expectedCash: expected,
      difference: { amount: (cents(counted.data) - cents(expected)) / 100, currency: expected.currency },
      openedByName: built.data.names.get(shift.openedByUserId)!, closedByName: built.data.names.get(access.userId)!, summary: built.data.summary };
    const stored = await deps.storeClosure(closedShift, access.companyId);
    return stored.success ? ok(closedShift) : stored;
  });
}

const cents = (money: Money) => Math.round(money.amount * 100);

/** The same person with the same counted amount lost the answer and gets the stored result. */
function repeatedClosing(shift: ClosedShift, counted: Money, userId: UserId): Result<ClosedShift, CloseRegisterError> {
  return shift.closedByUserId === userId && cents(shift.countedAmount) === cents(counted)
    ? ok(shift) : err({ code: "SHIFT_ALREADY_CLOSED", message: "The shift is already closed", closedByName: shift.closedByName });
}
