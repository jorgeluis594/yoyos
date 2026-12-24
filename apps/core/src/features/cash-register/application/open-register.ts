import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Currency, Money } from "@shared/money";
import { parseOpeningAmount, type CashRegisterId, type InvalidAmount, type OpenShift, type RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { BranchId } from "@core/src/features/branches/domain/branch";

/** `branchId` is one the person was already authorized for. */
export type OpenRegisterInput = Readonly<{ shiftId: RegisterShiftId; openingAmount: number; branchId: BranchId }>;
export type OpenRegisterAccess = Readonly<{ companyId: CompanyId; userId: UserId; currency: Currency }>;
export type RegisterFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
/** Someone else opened it first: who, when and with how much. */
export type ShiftAlreadyOpen = Readonly<{ code: "SHIFT_ALREADY_OPEN"; message: string; openedByName: string; openedAt: Date; openingAmount: Money }>;
/** The id belongs to a shift that was already closed: repeating it can never open one. */
export type ShiftIdClosed = Readonly<{ code: "SHIFT_ALREADY_CLOSED"; message: string }>;
export type OpenRegisterError = InvalidAmount | ShiftAlreadyOpen | ShiftIdClosed | RegisterFailure;

export type OpenRegisterDependencies = Readonly<{
  transaction: <T>(work: () => Promise<Result<T, OpenRegisterError>>) => Promise<Result<T, OpenRegisterError>>;
  /** Inserts the register of the branch if it has none; answers that of the branch. */
  ensureBranchRegister: (id: CashRegisterId, createdAt: Date, companyId: CompanyId, branchId: BranchId) => Promise<Result<CashRegisterId, RegisterFailure>>;
  /** `false` when the register already has an open shift or the id is taken; nothing is written then. */
  insertShift: (shift: OpenShift, companyId: CompanyId) => Promise<Result<boolean, RegisterFailure>>;
  findOpenShift: (companyId: CompanyId, branchId: BranchId) => Promise<Result<OpenShift | null, RegisterFailure>>;
  shiftExists: (shiftId: RegisterShiftId, companyId: CompanyId) => Promise<Result<boolean, RegisterFailure>>;
  findUserNames: (userIds: readonly UserId[]) => Promise<Result<ReadonlyMap<string, string>, RegisterFailure>>;
  newRegisterId: () => CashRegisterId;
  clock: () => Date;
}>;

export async function openRegister(input: OpenRegisterInput, access: OpenRegisterAccess, deps: OpenRegisterDependencies): Promise<Result<OpenShift, OpenRegisterError>> {
  const amount = parseOpeningAmount(input.openingAmount, access.currency);
  if (!amount.success) return amount;
  const open = await deps.transaction(async () => {
    const now = deps.clock();
    const register = await deps.ensureBranchRegister(deps.newRegisterId(), now, access.companyId, input.branchId);
    if (!register.success) return register;
    const shift: OpenShift = { status: "open", id: input.shiftId, registerId: register.data, branchId: input.branchId, openingAmount: amount.data, openedAt: now, openedByUserId: access.userId };
    const inserted = await deps.insertShift(shift, access.companyId);
    if (!inserted.success) return inserted;
    return inserted.data ? ok(shift) : readWinner(input, access, deps);
  });
  // A repeated opening gets its own shift, with the stored amount; anyone else learns who opened first.
  if (!open.success || open.data.id === input.shiftId) return open;
  const names = await deps.findUserNames([open.data.openedByUserId]);
  if (!names.success) return names;
  const openedByName = names.data.get(open.data.openedByUserId);
  if (openedByName === undefined) return err({ code: "INVALID_STORED_DATA", message: "Unable to read who opened the register" });
  return err({ code: "SHIFT_ALREADY_OPEN", message: "The register is already open", openedByName, openedAt: open.data.openedAt, openingAmount: open.data.openingAmount });
}

/** The insert conflicted: the shift that is open, or why there is none. */
async function readWinner({ shiftId, branchId }: OpenRegisterInput, access: OpenRegisterAccess, deps: OpenRegisterDependencies): Promise<Result<OpenShift, OpenRegisterError>> {
  const open = await deps.findOpenShift(access.companyId, branchId);
  if (!open.success) return open;
  if (open.data) return ok(open.data);
  const used = await deps.shiftExists(shiftId, access.companyId);
  if (!used.success) return used;
  if (used.data) return err({ code: "SHIFT_ALREADY_CLOSED", message: "That shift was already closed" });
  // It was closed in this instant: the caller can try again.
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to open the register" });
}
