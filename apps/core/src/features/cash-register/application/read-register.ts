import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import type { Expense } from "@core/src/features/cash-register/domain/expense";
import type { OpenShift, RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { peopleOfSummary, summarizeShift, type ShiftSummary } from "@core/src/features/cash-register/domain/shift-summary";
import type { ReadShiftSales } from "@core/src/features/orders/application/read-shift-sales";
import type { BranchId } from "@core/src/features/branches/domain/branch";

export type RegisterState =
  | Readonly<{ status: "closed" }>
  | Readonly<{ status: "open"; shift: OpenShift & Readonly<{ openedByName: string }>; summary: ShiftSummary }>;

export type SummaryDependencies = Readonly<{
  readShiftSales: ReadShiftSales;
  listExpenses: (shiftId: RegisterShiftId, companyId: CompanyId) => Promise<Result<readonly Expense[], RegisterFailure>>;
  /** Reads through the connection of the caller's transaction. */
  findPeopleNames: (userIds: readonly UserId[], companyId: CompanyId) => Promise<Result<ReadonlyMap<string, string>, RegisterFailure>>;
}>;

export type ReadRegisterDependencies = SummaryDependencies & Readonly<{
  inSnapshot: <T>(read: () => Promise<Result<T, RegisterFailure>>) => Promise<Result<T, RegisterFailure>>;
  findOpenShift: (companyId: CompanyId, branchId: BranchId) => Promise<Result<OpenShift | null, RegisterFailure>>;
}>;

/** The summary of a shift as it stands, with the names of everyone it shows and of `alsoNamed`: one read for sales, one for expenses, one for names. */
export async function buildSummary(shift: OpenShift, companyId: CompanyId, alsoNamed: readonly UserId[], deps: SummaryDependencies):
  Promise<Result<Readonly<{ summary: ShiftSummary; names: ReadonlyMap<string, string> }>, RegisterFailure>> {
  const sales = await deps.readShiftSales(shift.id);
  if (!sales.success) return sales;
  const expenses = await deps.listExpenses(shift.id, companyId);
  if (!expenses.success) return expenses;
  const ids = [...new Set([...peopleOfSummary(sales.data, expenses.data), ...alsoNamed])];
  const names = await deps.findPeopleNames(ids, companyId);
  if (!names.success) return names;
  if (ids.some((id) => !names.data.has(id))) return err({ code: "INVALID_STORED_DATA", message: "Unable to read the people of the shift" });
  return ok({ summary: summarizeShift(shift.openingAmount, sales.data, expenses.data, names.data), names: names.data });
}

export function readRegister(access: Readonly<{ companyId: CompanyId; branchId: BranchId }>, deps: ReadRegisterDependencies): Promise<Result<RegisterState, RegisterFailure>> {
  return deps.inSnapshot<RegisterState>(async () => {
    const shift = await deps.findOpenShift(access.companyId, access.branchId);
    if (!shift.success) return shift;
    if (!shift.data) return ok({ status: "closed" });
    const built = await buildSummary(shift.data, access.companyId, [shift.data.openedByUserId], deps);
    if (!built.success) return built;
    return ok({ status: "open", shift: { ...shift.data, openedByName: built.data.names.get(shift.data.openedByUserId)! }, summary: built.data.summary });
  });
}
