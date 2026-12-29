import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Unavailable } from "@core/src/features/team/application/team-ports";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { orders } from "@core/src/features/orders/composition";

type RemovePersonName = (companyId: CompanyId, userId: UserId) => Promise<Result<null, Unavailable>>;

/** Each feature that copies a person's name into its records adds its remover here; the deletion's transaction runs them last. */
const removers: readonly RemovePersonName[] = [orders.removePersonName, cashRegister.removePersonName];

export const removePersonName: RemovePersonName = async (companyId, userId) => {
  for (const remove of removers) {
    const removed = await remove(companyId, userId);
    if (!removed.success) return removed;
  }
  return ok(null);
};
