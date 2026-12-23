import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Currency, Money } from "@shared/money";
import { parseOpeningAmount, type CashRegisterId, type InvalidAmount, type OpenShift, type RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";

export type OpenRegisterInput = Readonly<{ shiftId: RegisterShiftId; openingAmount: number }>;
export type OpenRegisterAccess = Readonly<{ companyId: CompanyId; userId: UserId; currency: Currency }>;
export type RegisterFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
/** Someone else opened it first: who, when and with how much. */
export type ShiftAlreadyOpen = Readonly<{ code: "SHIFT_ALREADY_OPEN"; message: string; openedByName: string; openedAt: Date; openingAmount: Money }>;
export type OpenRegisterError = InvalidAmount | ShiftAlreadyOpen | RegisterFailure;

export type OpenRegisterDependencies = Readonly<{
  transaction: <T>(work: () => Promise<Result<T, OpenRegisterError>>) => Promise<Result<T, OpenRegisterError>>;
  /** Inserts the main register if the company has none; answers the main one. */
  ensureMainRegister: (id: CashRegisterId, createdAt: Date, companyId: CompanyId) => Promise<Result<CashRegisterId, RegisterFailure>>;
  /** `false` when the register already has an open shift or the id is taken; nothing is written then. */
  insertShift: (shift: OpenShift, companyId: CompanyId) => Promise<Result<boolean, RegisterFailure>>;
  findOpenShift: (companyId: CompanyId) => Promise<Result<OpenShift | null, RegisterFailure>>;
  findUserNames: (userIds: readonly UserId[]) => Promise<Result<ReadonlyMap<string, string>, RegisterFailure>>;
  newRegisterId: () => CashRegisterId;
  clock: () => Date;
}>;

export async function openRegister(input: OpenRegisterInput, access: OpenRegisterAccess, deps: OpenRegisterDependencies): Promise<Result<OpenShift, OpenRegisterError>> {
  const amount = parseOpeningAmount(input.openingAmount, access.currency);
  if (!amount.success) return amount;
  return deps.transaction(async () => {
    const now = deps.clock();
    const register = await deps.ensureMainRegister(deps.newRegisterId(), now, access.companyId);
    if (!register.success) return register;
    const shift: OpenShift = { status: "open", id: input.shiftId, registerId: register.data, openingAmount: amount.data, openedAt: now, openedByUserId: access.userId };
    const inserted = await deps.insertShift(shift, access.companyId);
    if (!inserted.success) return inserted;
    return inserted.data ? ok(shift) : readWinner(input.shiftId, access, deps);
  });
}

/** The insert conflicted: a repeated opening gets its own shift, anyone else learns who opened first. */
async function readWinner(shiftId: RegisterShiftId, access: OpenRegisterAccess, deps: OpenRegisterDependencies): Promise<Result<OpenShift, OpenRegisterError>> {
  const open = await deps.findOpenShift(access.companyId);
  if (!open.success) return open;
  // No open shift: it was closed in this instant, or the id belongs to a closed one. The caller can try again.
  if (!open.data) return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to open the register" });
  if (open.data.id === shiftId) return ok(open.data);
  const names = await deps.findUserNames([open.data.openedByUserId]);
  if (!names.success) return names;
  const openedByName = names.data.get(open.data.openedByUserId);
  if (openedByName === undefined) return err({ code: "INVALID_STORED_DATA", message: "Unable to read who opened the register" });
  return err({ code: "SHIFT_ALREADY_OPEN", message: "The register is already open", openedByName, openedAt: open.data.openedAt, openingAmount: open.data.openingAmount });
}
