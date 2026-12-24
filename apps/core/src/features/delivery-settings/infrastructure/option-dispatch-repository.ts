import { err, ok } from "@shared/functional";
import { parseDispatchPlan, type DispatchPlan } from "@shared/dispatch-days";
import type { Result } from "@shared/result";
import type { QuotationStorageError } from "@core/src/features/delivery-settings/application/create-quotation";
import { dispatchFromColumns } from "@core/src/features/delivery-settings/infrastructure/dispatch-columns";
import { prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { log } from "@core/src/shared/infrastructure/logger";

/** The dispatch plan of one option of the company, enabled or not. Null when the company has no such option. */
export async function readOptionDispatchPlan(companyId: string, optionId: string): Promise<Result<Readonly<{ plan: DispatchPlan | null }> | null, QuotationStorageError>> {
  requireActiveTransaction(companyId);
  try {
    const row = await prisma.deliveryOption.findFirst({ where: { companyId, id: optionId }, select: { dispatchWeekdays: true, transitDays: true } });
    if (!row) return ok(null);
    const stored = dispatchFromColumns(row);
    if (stored === null) return ok({ plan: null });
    const plan = parseDispatchPlan(stored);
    if (plan.success) return ok({ plan: plan.data });
    log.error({ event: "delivery_option_dispatch_stored_data_invalid", companyId, optionId }, "Invalid stored dispatch plan");
    return err({ code: "INTERNAL_ERROR", message: "Invalid stored dispatch plan" });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "delivery_option_dispatch_read_failed", companyId, optionId, err: cause }, "Unable to read dispatch days");
    return err({ code: "SERVICE_UNAVAILABLE", message: "Unable to read dispatch days" });
  }
}
