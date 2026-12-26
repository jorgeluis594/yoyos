import type { QuotedDeliveryRate } from "@core/src/features/delivery-settings/domain/quotation";
import type { AgencyLevel } from "@core/src/features/delivery-settings/domain/nearest-agencies";

/** What a quotation offered, for the log: how near its agencies are and how many rates have dispatch days. */
export function quotationMetrics(rates: readonly QuotedDeliveryRate[]): Readonly<{ agencyLevels: readonly AgencyLevel[]; dispatchRateCount: number }> {
  const levels = new Set(rates.flatMap(quoted => "level" in quoted ? [quoted.level] : []));
  return { agencyLevels: (["district", "province", "department"] as const).filter(level => levels.has(level)),
    dispatchRateCount: rates.filter(quoted => quoted.dispatch !== null).length };
}
