import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Money } from "@shared/money";
import type { RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import type { SignedMoney } from "@core/src/features/cash-register/domain/shift-summary";
import type { ClosedShift, RegisterShift, RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { BranchId } from "@core/src/features/branches/domain/branch";

export const shiftsPageSize = 20;

/** What the list of earlier shifts shows of one, without its summary. */
export type ClosedShiftRow = Readonly<{
  id: RegisterShiftId; branch: Readonly<{ id: BranchId; name: string }>; openedAt: Date; openedByUserId: UserId; closedAt: Date; closedByUserId: UserId; soldAmount: Money; difference: SignedMoney;
}>;
export type ListedShift = ClosedShiftRow & Readonly<{ openedByName: string; closedByName: string }>;
export type ShiftsPage = Readonly<{ shifts: readonly ListedShift[]; page: number; total: number }>;

export type ListShiftsDependencies = Readonly<{
  listClosedShifts: (page: Readonly<{ offset: number; limit: number }>, companyId: CompanyId, branchId: BranchId | null) => Promise<Result<Readonly<{ rows: readonly ClosedShiftRow[]; total: number }>, RegisterFailure>>;
  findUserNames: (userIds: readonly UserId[]) => Promise<Result<ReadonlyMap<string, string>, RegisterFailure>>;
}>;

/** Closed shifts, newest first, of one branch or of all with `branchId` null. `page` starts at 1. */
export async function listShifts(input: Readonly<{ page: number; branchId: BranchId | null }>, access: Readonly<{ companyId: CompanyId }>, deps: ListShiftsDependencies): Promise<Result<ShiftsPage, RegisterFailure>> {
  const found = await deps.listClosedShifts({ offset: (input.page - 1) * shiftsPageSize, limit: shiftsPageSize }, access.companyId, input.branchId);
  if (!found.success) return found;
  const names = await deps.findUserNames([...new Set(found.data.rows.flatMap((row) => [row.openedByUserId, row.closedByUserId]))]);
  if (!names.success) return names;
  const shifts: ListedShift[] = [];
  for (const row of found.data.rows) {
    const openedByName = names.data.get(row.openedByUserId), closedByName = names.data.get(row.closedByUserId);
    if (openedByName === undefined || closedByName === undefined) return err({ code: "INVALID_STORED_DATA", message: "Unable to read the people of the shift" });
    shifts.push({ ...row, openedByName, closedByName });
  }
  return ok({ shifts, page: input.page, total: found.data.total });
}

export type ReadShiftAccess = Readonly<{ companyId: CompanyId; userId: UserId; mayReviewShifts: boolean }>;
export type ReadShiftError = Readonly<{ code: "SHIFT_NOT_FOUND"; message: string }> | RegisterFailure;

export type ReadShiftDependencies = Readonly<{
  findShift: (shiftId: RegisterShiftId, companyId: CompanyId) => Promise<Result<RegisterShift | null, RegisterFailure>>;
  /** Whether the same register opened a shift after this one. */
  openedAfter: (shift: ClosedShift, companyId: CompanyId) => Promise<Result<boolean, RegisterFailure>>;
}>;

/** A closed shift. Without `mayReviewShifts`, only one the person closed and after which no other was opened. */
export async function readShift(input: Readonly<{ shiftId: RegisterShiftId }>, access: ReadShiftAccess, deps: ReadShiftDependencies): Promise<Result<ClosedShift, ReadShiftError>> {
  const notFound = err({ code: "SHIFT_NOT_FOUND" as const, message: "Shift not found" });
  const found = await deps.findShift(input.shiftId, access.companyId);
  if (!found.success) return found;
  const shift = found.data;
  if (shift?.status !== "closed") return notFound;
  if (access.mayReviewShifts) return ok(shift);
  if (shift.closedByUserId !== access.userId) return notFound;
  const later = await deps.openedAfter(shift, access.companyId);
  if (!later.success) return later;
  return later.data ? notFound : ok(shift);
}
