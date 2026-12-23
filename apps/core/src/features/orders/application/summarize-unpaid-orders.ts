import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import { checkedCriteria, type AggregateCriteria } from "@core/src/features/orders/application/list-order-aggregates";

/** Over every unpaid order matching the listing filters, whatever the page. Balance = total − confirmed payments; reported payments do not reduce it. */
export type UnpaidSummary = Readonly<{ count: number; withPendingReport: number; owed: readonly Money[] }>;
type SummaryError = Readonly<{ code: "INVALID_ORDER" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

export async function summarizeUnpaidOrders(criteria: AggregateCriteria, context: OrderAccess,
  summarizeUnpaid: (criteria: AggregateCriteria, companyId: CompanyId) => Promise<Result<UnpaidSummary, SummaryError>>): Promise<Result<UnpaidSummary, SummaryError>> {
  const checked = checkedCriteria(criteria);
  return checked.success ? summarizeUnpaid(checked.data, context.companyId) : checked;
}
