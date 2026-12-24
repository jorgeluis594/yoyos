import { expect, test } from "vitest";
import type { QuotedDeliveryRate } from "@core/src/features/delivery-settings/domain/quotation";
import { quotationMetrics } from "@core/src/features/delivery-settings/domain/quotation-metrics";

const agencyRate = (level: string, dispatch: object | null) => ({ rate: { method: "agency" }, level, dispatch }) as unknown as QuotedDeliveryRate;
const homeRate = { rate: { method: "home" }, dispatch: { days: [], transitDays: 1 } } as unknown as QuotedDeliveryRate;

test("a quotation reports how near its agencies are, without repeats, and how many rates have dispatch days", () => {
  expect(quotationMetrics([])).toEqual({ agencyLevels: [], dispatchRateCount: 0 });
  expect(quotationMetrics([homeRate, agencyRate("department", null), agencyRate("district", {}), agencyRate("district", null)]))
    .toEqual({ agencyLevels: ["district", "department"], dispatchRateCount: 2 });
});
