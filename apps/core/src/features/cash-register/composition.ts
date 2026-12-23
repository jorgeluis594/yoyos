import { randomUUID } from "node:crypto";
import { err } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { afterTransactionCommit, getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { findUserNames } from "@core/src/features/users/composition";
import { openRegister, type OpenRegisterAccess, type OpenRegisterDependencies, type OpenRegisterInput, type RegisterFailure } from "@core/src/features/cash-register/application/open-register";
import type { CashRegisterId, RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import { ensureMainRegister, findOpenShift, insertShift, lockOpenShift } from "@core/src/features/cash-register/infrastructure/shift-repository";

const unavailable: RegisterFailure = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to access the register" };

const transaction: OpenRegisterDependencies["transaction"] = async (work) => {
  try {
    return await withinTransaction(work, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_complete_register_transaction", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_complete_register_transaction");
    return err(unavailable);
  }
};

const names: OpenRegisterDependencies["findUserNames"] = async (ids) => {
  const found = await findUserNames(ids);
  return found.success ? found : err(unavailable);
};

/** The capabilities of the register. They run inside the company's tenant context. */
export const cashRegister = {
  openRegister: async (input: OpenRegisterInput, access: OpenRegisterAccess) => {
    if (getCompanyId() !== access.companyId) throw new Error("Register company differs from tenant context");
    return openRegister(input, access, { transaction, ensureMainRegister, findOpenShift, findUserNames: names,
      insertShift: async (shift, companyId) => {
        const inserted = await insertShift(shift, companyId);
        if (inserted.success && inserted.data)
          afterTransactionCommit(() => log.info({ event: "register_opened", companyId, userId: access.userId, shiftId: shift.id }, "register_opened"));
        return inserted;
      },
      newRegisterId: () => randomUUID() as CashRegisterId, clock: () => new Date() });
  },
  /** The open shift without its summary; `null` when the register is closed. */
  findOpenShift: () => findOpenShift(getCompanyId() as OpenRegisterAccess["companyId"]),
  /** Only inside a transaction: keeps the shift open until it ends. */
  lockOpenShift: (shiftId: RegisterShiftId): ReturnType<typeof lockOpenShift> => lockOpenShift(shiftId, getCompanyId() as OpenRegisterAccess["companyId"]),
};
